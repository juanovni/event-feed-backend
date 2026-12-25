import type { Prisma, SupportCase, SupportPriority } from "@prisma/client";
import prisma from "../../prisma/client";

const minutes = { URGENT: 10, HIGH: 30, NORMAL: 120 };
export function deadline(priority: SupportPriority, start = new Date(), customer = false) {
  return new Date(start.getTime() + (customer ? 720 : minutes[priority]) * 60000);
}

type Change = "customer" | "delay" | "urgent" | "overdue" | "answer" | "reminder" | "resolved" | "failure";
const labels = {
  delay: "Tu caso sigue abierto", customer: "Nuevo mensaje de soporte", urgent: "Caso urgente", overdue: "Caso sin respuesta",
  answer: "Tu asesor respondió", reminder: "Tu caso espera una respuesta",
  resolved: "Caso resuelto", failure: "Respuesta de WhatsApp sin confirmar",
};

export async function caseNotice(tx: Prisma.TransactionClient, row: SupportCase, change: Change) {
  const staff = ["customer", "urgent", "overdue", "failure"].includes(change);
  const urgent = change === "urgent" || change === "overdue" || change === "failure";
  const title = labels[change];
  const message = row.code + " · " + (change === "delay" ? "Todavía no hay respuesta. Avisamos al equipo de atención." : staff ? "Revisa la bandeja de atención." : "Abre Mis casos para ver el seguimiento.");
  const href = (staff ? "/admin/soporte" : "/soporte") + "?caso=" + row.code;
  const targets = staff ? await tx.user.findMany({
    where: { role: "admin", ...(!urgent && row.assigneeId ? { id: row.assigneeId } : {}) }, select: { id: true },
  }) : row.ownerId ? [{ id: row.ownerId }] : [];
  if (targets.length) await tx.notification.createMany({
    data: targets.map(({ id }) => ({ userId: id, adminOnly: staff, title, message, href,
      type: urgent ? "warning" : change === "resolved" ? "success" : "info" })),
  });
  // Human answers already have a direct send. Only queue additional service notices.
  if (urgent || (!staff && row.chatKey && change !== "answer")) {
    await tx.noticeJob.createMany({ skipDuplicates: true, data: [{ createdAt: new Date(),
      key: change + ":" + row.code + ":" + row.version, source: row.code, kind: change,
    }] });
  }
}

export async function followCases(now = new Date()) {
  const rows = await prisma.supportCase.findMany({
    where: { followUpAt: { lte: now }, status: { not: "RESOLVED" } },
    orderBy: { followUpAt: "asc" }, take: 100,
  });
  for (const row of rows) await prisma.$transaction(async tx => {
    // Compare the version and deadline, so an answer or another worker cancels this reminder.
    const claimed = await tx.supportCase.updateMany({
      where: { code: row.code, version: row.version, followUpAt: row.followUpAt },
      data: { followUpAt: null },
    });
    if (!claimed.count) return;
    const waiting = row.status === "WAITING";
    await caseNotice(tx, row, waiting ? "reminder" : "overdue");
    if (!waiting) await caseNotice(tx, row, "delay");
    await tx.supportEntry.create({ data: {
      caseCode: row.code, kind: waiting ? "system" : "overdue",
      body: waiting ? "Se programó un recordatorio de seguimiento." : "Se alertó al equipo por falta de respuesta.",
    } });
  });
}
