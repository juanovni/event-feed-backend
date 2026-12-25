import { hasFreeAdmission } from "../admission/admission-statistics.service";
import type { NoticeJob, Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { followCases } from "./case-notices";
import { isWhatsAppConfigured, sendWhatsAppText, WhatsAppSendRejected } from "./whatsapp.service";
import { whatsappChatKey, whatsappServiceWindowMs } from "../whatsapp/whatsapp-chat-consent.service";

const minute = 60000;
const hour = 60 * minute;

// Discover committed changes outside checkout. The unique keys survive restarts and dismissal.
export async function discoverNotices(now: Date) {
  const activation = await prisma.noticeJob.findUnique({ where: { key: "activation" } });
  if (!activation) return;
  const since = new Date(Math.max(+activation.createdAt, +now - 24 * hour));
  await prisma.$executeRaw`
    WITH candidates AS (
      SELECT 'payment:' || p.id || ':' || p.status AS k, p.status AS kind, p.id AS source
      FROM "PaymentAttempt" p
      WHERE p."updatedAt" >= ${since} AND (p.status IN ('approved','rejected','canceled')
        OR (p.status = 'pending' AND p."createdAt" <= ${new Date(+now - 5 * minute)}))
      UNION ALL
      SELECT 'payment:' || r."attemptId" || ':rejected', 'rejected', r."attemptId"
      FROM "SmartPayReview" r WHERE r.decision = 'REJECTED' AND r."createdAt" >= ${since}
      UNION ALL
      SELECT 'refund:' || r.id, 'refund', r."attemptId" FROM "PaymentReversalMovement" r
      WHERE r.kind = 'REFUND' AND r.stage = 'CONFIRMED' AND r."createdAt" >= ${since}
      UNION ALL
      SELECT 'event:' || a.id || ':' || extract(epoch from e."eventDate") || ':' ||
        CASE WHEN e."eventDate" <= ${new Date(+now + 2 * hour)} THEN 'soon' ELSE 'day' END,
        CASE WHEN e."eventDate" <= ${new Date(+now + 2 * hour)} THEN 'soon' ELSE 'day' END, a.id
      FROM "EventAttendance" a JOIN "Event" e ON e.id = a."eventId"
      WHERE e."publicationStatus" = 'published' AND NOT e."pastEventArchive"
        AND e."eventDate" > ${now} AND e."eventDate" <= ${new Date(+now + 24 * hour)}
        AND a."createdAt" <= ${new Date(+now - 5 * minute)}
    )
    INSERT INTO "NoticeJob" ("key", kind, source, "dueAt")
      SELECT k, kind, source, ${now} FROM candidates c
      WHERE NOT EXISTS (SELECT 1 FROM "NoticeJob" j WHERE j.key = c.k)
      LIMIT 250 ON CONFLICT DO NOTHING`;
}

type Notice = { recipient?: string; text: string; href: string; web?: { userId: string; title: string; message: string } };
const paymentTitles = {
  canceled: "Compra cancelada", approved: "Compra confirmada", pending: "Pago pendiente", rejected: "Pago rechazado", refund: "Reembolso confirmado",
};

async function resolveNotice(tx: Prisma.TransactionClient, job: NoticeJob, now: Date): Promise<Notice | undefined> {
  const { source, kind } = job;
  if (kind === "day" || kind === "soon") {
    const attendance = await tx.eventAttendance.findUnique({
      where: { id: source }, select: { userId: true, eventId: true, admissionExpiresAt: true,
        event: { select: { title: true, publicationStatus: true, pastEventArchive: true, eventDate: true, cost: true, eventTicketTypes: { select: { price: true } } } },
        pass: { select: { redeemedAt: true, refundedAt: true } } },
    });
    if (!attendance) return;
    const { event, userId, eventId } = attendance;
    const remaining = +event.eventDate - +now;
    if (event.publicationStatus !== "published" || event.pastEventArchive || remaining <= 0 || remaining > 24 * hour ||
        (kind === "soon") !== (remaining <= 2 * hour) ||
        !job.key.includes(":" + (+event.eventDate / 1000).toFixed(6) + ":")) return;
    const item = await tx.ticketItem.findFirst({
      where: { eventId, ticket: { userId, isPaid: true },
        OR: [{ passes: { none: {} } }, { passes: { some: { userId, redeemedAt: null, refundedAt: null } } }],
        AND: [{ OR: [{ admissionExpiresAt: null }, { admissionExpiresAt: { gt: now } }] }] },
      select: { ticket: { select: { whatsappConfirmation: { select: { recipient: true, status: true } } } } },
      orderBy: { id: "asc" },
    });
    if (!item && (!hasFreeAdmission(event) || attendance.pass?.refundedAt || attendance.pass?.redeemedAt ||
        (attendance.admissionExpiresAt && attendance.admissionExpiresAt <= now))) return;
    const chat = item?.ticket.whatsappConfirmation;
    const title = kind === "soon" ? "Tu evento empieza pronto" : "Tu evento es en las próximas 24 horas";
    return { recipient: chat?.status === "sent" ? chat.recipient : undefined, href: "/tickets",
      text: title + ". Revisa el horario y el acceso en tu cuenta.",
      web: { userId, title, message: event.title + " · " + event.eventDate.toLocaleString("es-EC", {
        dateStyle: "medium", timeStyle: "short", timeZone: "America/Guayaquil",
      }) + " (hora continental de Ecuador). Consulta tu acceso." } };
  }
  if (Object.prototype.hasOwnProperty.call(paymentTitles, kind)) {
    const payment = await tx.paymentAttempt.findUnique({ where: { id: source },
      select: { status: true, abandonAfter: true, confirmationStartedAt: true,
        smartPayCheckout: { select: { review: { select: { decision: true } } } },
        ticket: { select: { userId: true, isPaid: true, whatsappConfirmation: { select: { recipient: true } } } },
        reversals: { where: { kind: "REFUND", stage: "CONFIRMED" }, select: { id: true }, take: 1 } },
    });
    if (!payment) return;
    const status = !payment.ticket.isPaid && payment.smartPayCheckout?.review?.decision === "REJECTED" ? "rejected" : payment.status;
    if (kind !== "refund" && status !== kind) return;
    if (kind === "approved" && (!payment.ticket.isPaid || payment.reversals.length)) return;
    if (kind === "pending" && (payment.ticket.isPaid || (payment.abandonAfter && payment.abandonAfter <= now && !payment.confirmationStartedAt))) return;
    const title = paymentTitles[kind as keyof typeof paymentTitles];
    const message = kind === "approved" ? "Tus entradas están en Tickets y accesos."
      : kind === "refund" ? "Se registró un reembolso. Consulta tus accesos actualizados."
      : "Consulta el estado en tu cuenta. Si ya ves un cargo, evita pagar de nuevo.";
    // Approved purchases already have their own consent and confirmation worker.
    return { recipient: kind === "approved" ? undefined : payment.ticket.whatsappConfirmation?.recipient,
      text: "Hay una actualización de tu compra. Consulta el estado en tu cuenta.",
      href: kind === "approved" || kind === "refund" || process.env.ASSISTANT_PUBLIC_ENABLED !== "true" ? "/tickets" : "/tickets/consulta/compras",
      web: { userId: payment.ticket.userId, title, message } };
  }
  if (kind === "access") {
    const ticket = await tx.ticket.findUnique({ where: { id: source, isPaid: true },
      select: { whatsappConfirmation: { select: { status: true, recipient: true } } } });
    if (ticket?.whatsappConfirmation?.status !== "sent") return;
    return { recipient: ticket.whatsappConfirmation.recipient, href: "/tickets",
      text: "Cambiaron las condiciones de ingreso de un evento. Consulta el horario y la vigencia en tu cuenta." };
  }
  const row = await tx.supportCase.findUnique({ where: { code: source } });
  if (!row) return;
  if (kind === "resolved" || kind === "reminder") {
    if (!row.recipient || row.chatKey !== whatsappChatKey(row.recipient) ||
        row.status !== (kind === "resolved" ? "RESOLVED" : "WAITING") || !job.key.endsWith(":" + row.version)) return;
    return { recipient: row.recipient, href: "", text: "Caso " + row.code + (kind === "resolved"
      ? " resuelto. Consulta *Mis casos* si necesitas ayuda."
      : " pendiente de tu respuesta. Para continuar escribe *Asesor:* seguido de tu mensaje.") };
  }
  if (row.status === "RESOLVED" || row.status === "WAITING" || (kind === "urgent" && row.priority !== "URGENT")
      || row.waitingSince > job.createdAt) return;
  if (kind === "delay") {
    if (!row.recipient || row.chatKey !== whatsappChatKey(row.recipient)) return;
    return { recipient: row.recipient, href: "", text: "El caso " + row.code + " sigue abierto. Todavía no hay respuesta. Avisamos al equipo de atención." };
  }
  return { recipient: process.env.WHATSAPP_SUPPORT_ALERT_PHONE, href: "/admin/soporte",
    text: kind === "urgent" ? "Hay un caso urgente en la bandeja de atención." : "Hay un caso que requiere seguimiento en la bandeja de atención." };
}

async function dispatch(job: NoticeJob, now: Date) {
  const notice = await prisma.$transaction(async tx => {
    const claim = await tx.noticeJob.updateMany({
      where: { key: job.key, status: "pending", dueAt: { lte: now }, attempts: job.attempts },
      data: { status: "sending", claimedAt: now, attempts: { increment: 1 } },
    });
    if (!claim.count) return;
    const notice = await resolveNotice(tx, job, new Date(Math.max(+now, Date.now())));
    if (notice?.web && !job.attempts) await tx.notification.create({ data: {
      ...notice.web, href: notice.href, type: job.kind === "rejected" ? "warning" : "info",
    } });
    if (!notice?.recipient) {
      await tx.noticeJob.update({ where: { key: job.key }, data: { status: notice?.web ? "done" : "skipped" } });
      return;
    }
    return notice;
  });
  if (!notice?.recipient) return;
  const to = notice.recipient;
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "";
  let status = "skipped", providerId: string | undefined;
  if (process.env.ENABLE_WHATSAPP_CATALOG_REPLIES === "true" && isWhatsAppConfigured() &&
      /^\d{5,20}$/.test(to) && URL.canParse(base) && new URL(base).protocol === "https:") {
    const consent = await prisma.whatsAppChatConsent.findUnique({ where: { contactHash: whatsappChatKey(to) } });
    const age = consent ? Date.now() - +consent.lastInboundAt : Infinity;
    if (consent?.followAllowed && consent.followDecisionAt && consent.followDecisionAt <= job.createdAt &&
        age >= 0 && age < whatsappServiceWindowMs) {
      try {
        const link = notice.href ? "\n" + new URL(notice.href, base).href : "";
        providerId = await sendWhatsAppText(to, notice.text + link + "\n\nPara dejar de recibir estos avisos escribe CANCELAR SEGUIMIENTO.");
        status = providerId ? "accepted" : "unknown";
      } catch (err) {
        status = err instanceof WhatsAppSendRejected
          ? err.status === 429 && job.attempts < 2 ? "pending" : "rejected" : "unknown";
      }
    }
  }
  await prisma.noticeJob.update({ where: { key: job.key }, data: { status, providerId,
    ...(status === "pending" ? { dueAt: new Date(Date.now() + (job.attempts + 1) * minute) } : {}) } });
}

export async function processNotices(now = new Date()) {
  await followCases(now);
  await discoverNotices(now);
  await prisma.noticeJob.updateMany({ where: { status: "sending", claimedAt: { lt: new Date(+now - 5 * minute) } },
    data: { status: "unknown" } });
  // Leave room for both support and large event batches on every pass.
  const fast = ["urgent", "failure", "overdue", "delay", "resolved", "reminder"];
  const due = { status: "pending", dueAt: { lte: now } };
  const support = await prisma.noticeJob.findMany({ where: { ...due, kind: { in: fast } }, orderBy: { dueAt: "asc" }, take: 50 });
  const jobs = support.concat(await prisma.noticeJob.findMany({ where: { ...due, kind: { notIn: fast } },
    orderBy: { dueAt: "asc" }, take: 100 - support.length }));
  for (let i = 0; i < jobs.length; i += 5) {
    await Promise.all(jobs.slice(i, i + 5).map(job => dispatch(job, now).catch(() => console.error("Error al procesar un aviso."))));
  }
}

export function startNotices() {
  const poll = async () => {
    try { await processNotices(); } catch { console.error("No se pudo ejecutar el seguimiento automático."); }
    finally { setTimeout(poll, 30000).unref(); }
  };
  void poll();
}
