import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import express, { NextFunction, Request, Response, Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth";
import prisma from "../../prisma/client";
import { maskBancoGuayaquilAccount, parseBancoGuayaquilEmail } from "../../services/smartpay/banco-guayaquil-email";

const router = Router();
export const smartPayEmailRoutes = Router();
const aliasSchema = z.email().max(254).transform(value => value.toLowerCase());
const connectionSchema = z.object({
  bankAccount: z.string().regex(/^\d{8,24}$/),
  beneficiaryName: z.string().trim().min(1).max(120),
  accountType: z.enum(["AHORROS", "CORRIENTE"]),
}).strict();
const publicConnection = {
  id: true, bankAccount: true, beneficiaryName: true, accountType: true,
  emailAlias: true, status: true, verifiedAt: true,
} satisfies Prisma.SmartPayConnectionSelect;

function presentConnection(connection: Prisma.SmartPayConnectionGetPayload<{ select: typeof publicConnection }>) {
  return { ...connection, bankAccount: maskBancoGuayaquilAccount(connection.bankAccount), bank: "BANCO_GUAYAQUIL" };
}

async function requireOrganizer(req: Request, res: Response, next: NextFunction) {
  const user = await prisma.user.findUnique({
    where: { id: String(req.user!.id) },
    select: { role: true },
  });
  if (user?.role !== "publisher") return res.sendStatus(403);
  res.set("Cache-Control", "no-store");
  next();
}

router.use(authenticate, requireOrganizer);

router.get("/connections", async (req, res) => {
  const connections = await prisma.smartPayConnection.findMany({
    where: { organizerId: String(req.user!.id) },
    orderBy: { createdAt: "desc" },
    select: publicConnection,
  });
  return res.json(connections.map(presentConnection));
});

router.post("/connections", async (req, res) => {
  const input = connectionSchema.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Datos de cuenta inválidos." });

  const domain = process.env.SMARTPAY_EMAIL_DOMAIN?.trim().toLowerCase();
  const alias = aliasSchema.safeParse(`bg-${randomBytes(12).toString("hex")}@${domain ?? ""}`);
  if (!alias.success) return res.sendStatus(503);

  try {
    const connection = await prisma.smartPayConnection.create({
      data: { ...input.data, organizerId: String(req.user!.id), emailAlias: alias.data },
      select: publicConnection,
    });
    return res.status(201).json(presentConnection(connection));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return res.status(409).json({ message: "No se pudo registrar esta cuenta." });
    }
    throw error;
  }
});

router.patch("/connections/:id/disable", async (req, res) => {
  const result = await prisma.smartPayConnection.updateMany({
    where: { id: String(req.params.id), organizerId: String(req.user!.id) },
    data: { status: "DISABLED" },
  });
  return res.sendStatus(result.count ? 204 : 404);
});

function authenticateWorker(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.SMARTPAY_EMAIL_SECRET?.trim();
  if (!secret || secret.length < 32) return res.sendStatus(503);
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(digest(req.get("Authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return res.sendStatus(401);
  }
  next();
}

smartPayEmailRoutes.post(
  "/email",
  authenticateWorker,
  express.raw({ type: "message/rfc822", limit: "256kb", inflate: false }),
  async (req, res) => {
    const alias = aliasSchema.safeParse(req.get("X-SmartPay-Recipient"));
    if (!alias.success || !Buffer.isBuffer(req.body) || !req.body.length) return res.sendStatus(400);

    const parsed = parseBancoGuayaquilEmail(req.body.toString("utf8"));
    const result = await prisma.$transaction(async tx => {
      const connection = await tx.smartPayConnection.findUnique({
        where: { emailAlias: alias.data },
        select: { id: true, bankAccount: true },
      });
      if (!connection) return null;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"smartpay-email:" + connection.id}))`;

      const existing = await tx.smartPayNotice.findUnique({
        where: { connectionId_deliveryKey: { connectionId: connection.id, deliveryKey: parsed.deliveryKey } },
      });
      if (existing) return { duplicate: true, notice: existing };

      let movementId: string | undefined;
      const movement = parsed.movement;
      if (movement?.beneficiaryMasked === maskBancoGuayaquilAccount(connection.bankAccount)) {
        const stored = await tx.smartPayMovement.upsert({
          where: { connectionId_reference: { connectionId: connection.id, reference: movement.reference } },
          create: { ...movement, connectionId: connection.id },
          update: {},
        });
        if (stored.amountCents === movement.amountCents &&
            stored.occurredAt.getTime() === movement.occurredAt.getTime()) {
          movementId = stored.id;
        }
      }

      const notice = await tx.smartPayNotice.create({
        data: {
          connectionId: connection.id,
          deliveryKey: parsed.deliveryKey,
          status: movement ? "REVIEW_REQUIRED" : "UNPARSED",
          movementId,
          parsedFields: movement && { ...movement, occurredAt: movement.occurredAt.toISOString() },
        },
      });
      return { duplicate: false, notice };
    });

    if (!result) return res.sendStatus(404);
    return res.status(result.duplicate ? 200 : 201).json({
      id: result.notice.id, status: result.notice.status, duplicate: result.duplicate,
    });
  },
);

export default router;
