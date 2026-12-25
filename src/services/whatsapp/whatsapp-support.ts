import { caseNotice, deadline } from "../notification/case-notices";
import prisma from "../../prisma/client";
import { whatsappChatKey } from "./whatsapp-chat-consent.service";
import { addCustomerMessage, newCase, priorityLabel, safeBody, statusLabel, textWarning } from "../support/support.service";

export const supportInstructions = "Para abrir un caso o responder al asesor, escribe *Asesor:* seguido del problema y el nombre del evento. El equipo recibirá ese texto. No compartas QR, claves ni datos bancarios.\n\nEjemplo: Asesor: Me cobraron dos veces en Festival Azul.\n\nEscribe *Mis casos* para consultar el estado.";

export async function supportCommand(from: string, text: string, inboundId: string, timestamp: Date) {
  const input = text.trim();
  const report = input.match(/^(?:asesor|soporte|nuevo caso)\s*:\s*([\s\S]*)$/i);
  const check = input.match(/^(?:(?:mis casos|mi caso|estado de mi caso|consultar caso)|(?:caso\s+)?(TNT-[a-f0-9]{12}))[.!?]*$/i);
  if (!report && !check) return;
  const chatKey = whatsappChatKey(from);
  if (check) {
    // A signed status request also opens a fresh service window for this chat.
    await prisma.supportCase.updateMany({
      where: { chatKey, status: { not: "RESOLVED" }, lastInboundAt: { lt: timestamp }, code: check[1]?.toUpperCase() },
      data: { lastInboundAt: timestamp },
    });
    const rows = await prisma.supportCase.findMany({
      where: { chatKey, code: check[1]?.toUpperCase() }, orderBy: [{ status: "asc" }, { updatedAt: "desc" }], take: 5,
    });
    if (!rows.length) return "No encontré casos de este chat.\n\n" + supportInstructions;
    return rows.map(row => row.code + " · " + statusLabel[row.status] + " · Prioridad " + priorityLabel[row.priority]).join("\n")
      + "\n\nEscribe *Asesor:* seguido de tu mensaje para continuar el caso activo o abrir uno si ya se resolvió.";
  }
  const parsed = safeBody.safeParse(report?.[1]);
  if (!parsed.success) return textWarning + " Usa el prefijo *Asesor:*.";
  const body = parsed.data;
  const row = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"support:" + chatKey}))`;
    const active = await tx.supportCase.findFirst({ where: { chatKey, status: { not: "RESOLVED" } } });
    if (active) return addCustomerMessage(tx, active, body, { inboundId, timestamp });
    const created = await tx.supportCase.create({ data: {
      ...newCase(body), chatKey, recipient: from, lastInboundAt: timestamp,
      entries: { create: { kind: "customer", body, inboundId } },
    } });
    await caseNotice(tx, created, created.priority === "URGENT" ? "urgent" : "customer");
    return created;
  });
  return "Mensaje registrado para atención humana.\n*Caso " + row.code + "* · " + statusLabel[row.status]
    + "\nPrioridad " + priorityLabel[row.priority] + ".\n\nConsulta *Mis casos* o añade información con *Asesor:* seguido del mensaje.";
}
