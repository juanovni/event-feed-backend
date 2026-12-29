import { caseNotice, deadline } from "../notification/case-notices";
import { randomBytes } from "node:crypto";
import type { Prisma, SupportCase, SupportPriority } from "@prisma/client";
import { z } from "zod";
import prisma from "../../prisma/client";
import { sendWhatsAppText, WhatsAppSendRejected } from "../notification/whatsapp.service";
import { whatsappChatKey, whatsappServiceWindowMs } from "../whatsapp/whatsapp-chat-consent.service";

export const categories = z.enum(["payment", "duplicate", "tickets", "access", "refund", "other"]);
export const priorities = z.enum(["URGENT", "HIGH", "NORMAL"]);
export const statuses = z.enum(["OPEN", "IN_PROGRESS", "WAITING", "RESOLVED"]);
export const statusLabel = { OPEN: "Abierto", IN_PROGRESS: "En atención", WAITING: "Esperando tu respuesta", RESOLVED: "Resuelto" };
export const priorityLabel = { NORMAL: "Normal", HIGH: "Alta", URGENT: "Urgente" };
export const categoryLabel = {
  payment: "Problema de pago", duplicate: "Cobro duplicado", tickets: "Entradas no recibidas",
  access: "Problema de ingreso", refund: "Reembolso", other: "Otra consulta",
};
export const safeBody = z.string().trim().min(3).max(1200).refine(text =>
  !/(?:\d[ -]?){13,}|\b(?:cvv|cvc|contraseña|clave|pin)\s*[:=]?\s*\d+|[a-z0-9_-]{32,}|https?:\/\//i.test(text));
export const textWarning = "Escribe entre 3 y 1200 caracteres sin enlaces, claves, QR ni datos de tarjeta.";
export class CaseError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function classify(body: string, category: z.infer<typeof categories> = "other") {
  if (/doble cobro|cobr(?:o|aron|ó).*(?:doble|dos veces|duplicado)/i.test(body)) return "duplicate";
  if (/qr.*(?:canjeado|usado)|no (?:me dejan|puedo) (?:entrar|ingresar)/i.test(body)) return "access";
  if (category !== "other") return category;
  if (/reembolso|devolución/i.test(body)) return "refund";
  if (/pago|cobro|cobraron|transferencia|payphone|smartpay/i.test(body)) return "payment";
  if (/entrada|boleto|ticket|\bqr\b/i.test(body)) return "tickets";
  return "other";
}

function initialPriority(category: string): SupportPriority {
  if (category === "duplicate" || category === "access") return "URGENT";
  if (category === "payment" || category === "tickets") return "HIGH";
  return "NORMAL";
}

export const newCase = (body: string, category?: z.infer<typeof categories>) => {
  const topic = classify(body, category);
  return { followUpAt: deadline(initialPriority(topic)), code: "TNT-" + randomBytes(6).toString("hex").toUpperCase(), category: topic, priority: initialPriority(topic) };
};

export function canReply(row: SupportCase) {
  return !!row.ownerId || !!(row.lastInboundAt && row.recipient && row.chatKey === whatsappChatKey(row.recipient)
    && row.lastInboundAt.getTime() <= Date.now() && row.lastInboundAt.getTime() + whatsappServiceWindowMs > Date.now());
}

export function summary(row: SupportCase, actor: string, admin: boolean) {
  return {
    code: row.code, purchaseId: row.purchaseId, channel: row.chatKey ? "WhatsApp" : "Assistant", category: categoryLabel[row.category],
    priority: row.priority, status: row.status, version: row.version, updatedAt: row.updatedAt, createdAt: row.createdAt,
    ...(admin ? { followUpAt: row.followUpAt, assigned: !!row.assigneeId, mine: row.assigneeId === actor, canReply: canReply(row) } : {}),
  };
}

export async function addCustomerMessage(tx: Prisma.TransactionClient, row: SupportCase, body: string,
  whatsapp?: { timestamp: Date; inboundId: string }) {
  const urgent = initialPriority(classify(body)) === "URGENT";
  const fresh = row.status === "WAITING" || row.status === "RESOLVED";
  const since = fresh ? new Date() : row.waitingSince;
  const updated = await tx.supportCase.update({
    where: { code: row.code, version: row.version },
    data: {
      version: { increment: 1 }, status: row.assigneeId ? "IN_PROGRESS" : "OPEN",
      waitingSince: since,
      ...(fresh || (urgent && row.priority !== "URGENT") ? { followUpAt: deadline(urgent ? "URGENT" : row.priority, since) } : {}),
      ...(urgent ? { priority: "URGENT" } : {}),
      ...(whatsapp && (!row.lastInboundAt || row.lastInboundAt < whatsapp.timestamp) ? { lastInboundAt: whatsapp.timestamp } : {}),
      entries: { create: { kind: "customer", body, inboundId: whatsapp?.inboundId } },
    },
  });
  await caseNotice(tx, updated, updated.priority === "URGENT" ? "urgent" : "customer");
  return updated;
}

const adminChange = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim") }), z.object({ action: z.literal("release") }),
  z.object({ action: z.literal("priority"), priority: priorities }),
  z.object({ action: z.literal("reply"), body: safeBody }),
  z.object({ action: z.literal("resolve") }), z.object({ action: z.literal("reopen") }),
]);
export const changeSchema = z.object({ version: z.number().int().positive(), change: adminChange });

export async function changeCase(code: string, actor: string, { change, version }: z.infer<typeof changeSchema>) {
  const row = await prisma.supportCase.findUnique({ where: { code } });
  if (!row) throw new CaseError(404, "Caso no encontrado.");
  if (row.version !== version || (row.assigneeId && row.assigneeId !== actor))
    throw new CaseError(409, "El caso cambió o pertenece a otro asesor. Actualiza la bandeja.");
  if (change.action === "claim" && row.assigneeId === actor) return;
  if (change.action !== "claim" && change.action !== "reopen" && row.assigneeId !== actor)
    throw new CaseError(409, "Toma el caso para gestionarlo.");
  if ((row.status === "RESOLVED") !== (change.action === "reopen"))
    throw new CaseError(409, "El estado del caso cambió.");
  const data: Prisma.SupportCaseUncheckedUpdateInput = { version: { increment: 1 } };
  let body: string;
  switch (change.action) {
    case "claim": data.assigneeId = actor; data.status = "IN_PROGRESS"; body = "Un asesor tomó el caso."; break;
    case "release": data.assigneeId = null; data.status = "OPEN"; body = "Caso devuelto a la bandeja."; break;
    case "priority": data.priority = change.priority; body = "Prioridad actualizada a " + priorityLabel[change.priority].toLowerCase() + "."; break;
    case "resolve": data.status = "RESOLVED"; data.assigneeId = null; body = "Caso resuelto."; break;
    case "reopen": data.status = "IN_PROGRESS"; data.assigneeId = actor; body = "Caso reabierto por un asesor."; break;
    case "reply":
      if (!canReply(row)) throw new CaseError(409, "Espera un nuevo mensaje del cliente en WhatsApp.");
      body = change.body;
      data.status = row.chatKey ? "IN_PROGRESS" : "WAITING";
      break;
  }
  const outbound = change.action === "reply" && !!row.recipient;
  // Claim this version and persist the attempt before contacting Meta. Never replay an ambiguous send.
  if (change.action === "resolve") data.followUpAt = null;
  if (change.action === "reopen" || (change.action === "reply" && !outbound)) {
    const since = new Date();
    data.waitingSince = since;
    data.followUpAt = deadline(row.priority, since, change.action === "reply");
  } else if (change.action === "priority" && row.status !== "WAITING" && row.followUpAt) {
    data.followUpAt = deadline(change.priority, row.waitingSince);
  } else if ((change.action === "release" || outbound) && row.status === "WAITING") {
    data.waitingSince = new Date();
    data.followUpAt = deadline(row.priority);
  }
  const entry = await prisma.$transaction(async tx => {
    const updated = await tx.supportCase.update({ where: { code, version }, data });
    if (change.action === "resolve") await caseNotice(tx, updated, "resolved");
    if (change.action === "reply" && !outbound) await caseNotice(tx, updated, "answer");
    if (updated.priority === "URGENT" && (change.action === "reopen" || change.action === "release" ||
        (change.action === "priority" && row.priority !== "URGENT"))) await caseNotice(tx, updated, "urgent");
    return tx.supportEntry.create({ data: {
      caseCode: code, actorId: actor, body, kind: change.action === "reply" ? "agent" : change.action === "resolve" ? "resolution" : "system",
      delivery: outbound ? "sending" : null,
    } });
  });
  if (!outbound || !row.recipient) return;
  let delivery: string;
  try {
    const accepted = await sendWhatsAppText(row.recipient,
      "*Asesor de TheNextTicket · " + code + "*\n" + body + "\n\nPara continuar, escribe *Asesor:* seguido de tu mensaje.");
    delivery = accepted ? "accepted" : "unknown";
  } catch (error) {
    delivery = error instanceof WhatsAppSendRejected ? "rejected" : "unknown";
  }
  await prisma.$transaction(async tx => {
    await tx.supportEntry.update({ where: { id: entry.id }, data: { delivery } });
    if (delivery !== "accepted") await caseNotice(tx, row, "failure");
    if (delivery === "accepted") await tx.supportCase.updateMany({
      where: { code, version: version + 1 }, data: { status: "WAITING", waitingSince: new Date(), followUpAt: deadline(row.priority, new Date(), true), version: { increment: 1 } },
    });
  });
  if (delivery !== "accepted") throw new CaseError(502, delivery === "rejected"
    ? "WhatsApp rechazó el envío. El mensaje no se entregó." : "Envío sin confirmar. Verifica antes de volver a responder.");
}
