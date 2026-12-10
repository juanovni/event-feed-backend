import type { Prisma } from "@prisma/client";
import express, { Router } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import prisma from "../../prisma/client";

import { automaticWhatsAppConfirmationEnabled, recordWhatsAppChatActivity } from "../../services/whatsapp/whatsapp-chat-consent.service";

const router = Router();

const notification = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({
    changes: z.array(z.object({ field: z.string(), value: z.unknown() })),
  })),
});

const messageBatch = z.object({
  metadata: z.object({ phone_number_id: z.string() }),
  messages: z.array(
    z.record(z.string(), z.json()).and(z.object({ id: z.string().min(1) })),
  ).optional(),
});

router.get("/webhook", (req, res) => {
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  const { "hub.mode": mode, "hub.verify_token": verifyToken, "hub.challenge": challenge } = req.query;

  if (!token || mode !== "subscribe" || verifyToken !== token || typeof challenge !== "string") {
    return res.sendStatus(403);
  }

  return res.type("text/plain").send(challenge);
});

router.post("/webhook", express.raw({ type: "application/json", inflate: false }), async (req, res) => {
  const secret = process.env.WHATSAPP_APP_SECRET;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!secret || !phoneNumberId) return res.sendStatus(503);

  const signature = req.get("x-hub-signature-256");
  if (!Buffer.isBuffer(req.body) || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
    return res.sendStatus(401);
  }

  const expected = createHmac("sha256", secret).update(req.body).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"))) {
    return res.sendStatus(401);
  }

  let body: unknown;
  try {
    body = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.sendStatus(400);
  }

  const event = notification.safeParse(body);
  if (!event.success) return res.sendStatus(400);

  const messages: Prisma.WhatsAppInboundMessageCreateManyInput[] = [];
  for (const entry of event.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const batch = messageBatch.safeParse(change.value);
      if (!batch.success) return res.sendStatus(400);
      if (batch.data.metadata.phone_number_id !== phoneNumberId) continue;
      for (const message of batch.data.messages ?? []) {
        messages.push({ id: message.id, payload: message });
      }
    }
  }

  if (messages.length) {
    try {
      if (automaticWhatsAppConfirmationEnabled()) {
        await prisma.$transaction(async tx => {
          const inserted = await tx.whatsAppInboundMessage.createManyAndReturn({
            data: messages, skipDuplicates: true, select: { payload: true },
          });
          for (const message of inserted) await recordWhatsAppChatActivity(tx, message.payload);
        });
      } else {
        await prisma.whatsAppInboundMessage.createMany({ data: messages, skipDuplicates: true });
      }
    } catch {
      return res.sendStatus(503);
    }
  }

  return res.sendStatus(200);
});

export default router;
