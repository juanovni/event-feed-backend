import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";

export class AdmissionPolicyError extends Error {}
export class AdmissionAccessDenied extends Error {}

export async function isAdmissionManager(userId: string, eventId: string) {
  const [user, event] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { userId: true } }),
  ]);
  return !!event && (user?.role === "admin" || (user?.role === "publisher" && event.userId === userId));
}

function formatter(timeZone: string) {
  try {
    if (!timeZone || /^[+-]/.test(timeZone)) throw new Error();
    return new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
  } catch {
    throw new AdmissionPolicyError("Ingresa una zona horaria IANA válida, como America/Bogota.");
  }
}

export function parseAdmissionTime(value: string | null, timeZone: string): Date | null {
  if (value === null) return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})([+-]\d{2}:\d{2})?$/.exec(value);
  if (!match) throw new AdmissionPolicyError("Usa AAAA-MM-DDTHH:mm y, si la hora se repite, agrega su desplazamiento UTC.");
  const local = match[1];
  const base = new Date(local + "Z");
  if (Number.isNaN(+base) || base.toISOString().slice(0, 16) !== local) {
    throw new AdmissionPolicyError("La fecha u hora no es válida.");
  }
  const format = formatter(timeZone);
  const localAt = (instant: Date) => {
    const parts = Object.fromEntries(format.formatToParts(instant).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  };
  if (match[2]) {
    const instant = new Date(local + match[2]);
    if (!Number.isNaN(+instant) && localAt(instant) === local) return instant;
    throw new AdmissionPolicyError("El desplazamiento UTC no corresponde a esa hora y zona.");
  }
  // Collect the offsets on either side of a local clock change, then verify each candidate.
  const candidates = new Set<number>();
  for (let hours = -48; hours <= 48; hours += 6) {
    const sample = new Date(+base + hours * 3600000);
    const offset = +new Date(localAt(sample) + "Z") - +sample;
    const candidate = new Date(+base - offset);
    if (localAt(candidate) === local) candidates.add(+candidate);
  }
  if (!candidates.size) throw new AdmissionPolicyError("Esa hora local no existe en la zona seleccionada.");
  if (candidates.size > 1) throw new AdmissionPolicyError("Esa hora local se repite. Agrega su desplazamiento UTC, por ejemplo -04:00 o -05:00.");
  return new Date([...candidates][0]);
}

export type AdmissionWindow = { opensAt: Date | null; closesAt: Date | null };
export function parseWindow(opens: string | null, closes: string | null, zone: string): AdmissionWindow {
  const opensAt = parseAdmissionTime(opens, zone);
  const closesAt = parseAdmissionTime(closes, zone);
  if ((opensAt === null) !== (closesAt === null) || (opensAt && closesAt && opensAt >= closesAt)) {
    throw new AdmissionPolicyError("Indica apertura y cierre, con el cierre posterior a la apertura.");
  }
  return { opensAt, closesAt };
}

export async function lockAdmissionEvents(tx: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return;
  await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
}

export async function snapshotPurchaseAdmission(tx: Prisma.TransactionClient, ticketId: string) {
  const [ticket] = await tx.$queryRaw<{ isPaid: boolean }[]>`SELECT "isPaid" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
  if (!ticket || ticket.isPaid) return new Map<string, Date | null>();
  const items = await tx.ticketItem.findMany({ where: { ticketId }, select: { id: true, eventId: true, eventTicketTypeId: true } });
  const eventIds = [...new Set(items.map(item => item.eventId))];
  await lockAdmissionEvents(tx, eventIds);
  const [events, types] = await Promise.all([
    tx.event.findMany({ where: { id: { in: eventIds } }, select: { id: true, admissionExpiresAt: true } }),
    tx.eventTicketType.findMany({
      where: { id: { in: items.flatMap(item => item.eventTicketTypeId ? [item.eventTicketTypeId] : []) } },
      select: { id: true, eventId: true, admissionSessionId: true },
    }),
  ]);
  const expiry = new Map(events.map(event => [event.id, event.admissionExpiresAt]));
  for (const item of items) {
    const type = types.find(type => type.id === item.eventTicketTypeId && type.eventId === item.eventId);
    await tx.ticketItem.update({
      where: { id: item.id },
      data: { admissionExpiresAt: expiry.get(item.eventId), admissionSessionId: type?.admissionSessionId ?? null },
    });
  }
  return expiry;
}

const eventFields = {
  title: true, admissionTimeZone: true, admissionExpiresAt: true, admissionOpensAt: true, admissionClosesAt: true,
} as const;

const sessionFields = { id: true, name: true, opensAt: true, closesAt: true } as const;

export async function getAdmissionPolicy(actorId: string, eventId: string) {
  if (!await isAdmissionManager(actorId, eventId)) throw new AdmissionAccessDenied("No autorizado.");
  return prisma.event.findUnique({
    where: { id: eventId },
    select: {
      ...eventFields,
      admissionSessions: { select: sessionFields, orderBy: { opensAt: "asc" } },
      eventTicketTypes: { select: { id: true, name: true, admissionSessionId: true }, orderBy: { name: "asc" } },
    },
  });
}

async function notifyAttendanceChange(tx: Prisma.TransactionClient, eventId: string, title: string, sessionId?: string) {
  const orders = await tx.ticket.findMany({
    where: {
      isPaid: true,
      TicketItem: { some: { eventId, ...(sessionId ? { admissionSessionId: sessionId } : {}) } },
    },
    select: { userId: true },
    distinct: ["userId"],
  });
  const attendees = sessionId ? [] : await tx.eventAttendance.findMany({ where: { eventId }, select: { userId: true } });
  const users = new Set([...orders, ...attendees].map(row => row.userId));
  if (users.size) await tx.notification.createMany({ data: [...users].map(userId => ({
    userId,
    href: "/tickets", title: "Cambio en las condiciones de ingreso",
    message: `Se actualizó el ingreso para «${title}». Consulta el horario y la vigencia actualizados en Mis entradas.`,
  })) });
  const linked = await tx.ticket.findMany({
    where: { isPaid: true, whatsappConfirmation: { is: { status: "sent" } },
      TicketItem: { some: { eventId, ...(sessionId ? { admissionSessionId: sessionId } : {}) } } },
    select: { id: true, userId: true }, distinct: ["userId"], orderBy: { createdAt: "desc" },
  });
  if (linked.length) await tx.noticeJob.createMany({ data: linked.map(ticket => ({
    key: "access:" + randomUUID(), source: ticket.id, kind: "access",
  })) });
}

export async function saveAdmissionPolicy(actorId: string, eventId: string, input: {
  timeZone: string; expires: string | null; opens: string | null; closes: string | null;
  extendExisting: boolean; reason: string;
}) {
  if (!await isAdmissionManager(actorId, eventId)) throw new AdmissionAccessDenied("No autorizado.");
  const timeZone = formatter(input.timeZone).resolvedOptions().timeZone;
  const expiresAt = parseAdmissionTime(input.expires, timeZone);
  const { opensAt, closesAt } = parseWindow(input.opens, input.closes, timeZone);
  if (input.extendExisting && !expiresAt) throw new AdmissionPolicyError("Indica el nuevo vencimiento para ampliar los pases emitidos.");
  await prisma.$transaction(async tx => {
    await lockAdmissionEvents(tx, [eventId]);
    const before = await tx.event.findUniqueOrThrow({ where: { id: eventId }, select: eventFields });
    const changes = {
      admissionTimeZone: timeZone, admissionExpiresAt: expiresAt, admissionOpensAt: opensAt, admissionClosesAt: closesAt,
    };
    if (opensAt && closesAt && await tx.admissionSession.count({
      where: { eventId, OR: [{ opensAt: { lt: opensAt } }, { closesAt: { gt: closesAt } }] },
    })) throw new AdmissionPolicyError("La ventana del evento debe incluir todas sus sesiones.");
    if (!input.extendExisting && JSON.stringify(changes) === JSON.stringify({
      admissionTimeZone: before.admissionTimeZone, admissionExpiresAt: before.admissionExpiresAt,
      admissionOpensAt: before.admissionOpensAt, admissionClosesAt: before.admissionClosesAt,
    })) return;
    await tx.event.update({ where: { id: eventId }, data: changes });
    if (input.extendExisting && expiresAt) {
      // Only extend finite terms. Unlimited rights and later deadlines are preserved.
      await tx.ticketItem.updateMany({
        where: { eventId, admissionExpiresAt: { lt: expiresAt }, ticket: { isPaid: true } },
        data: { admissionExpiresAt: expiresAt },
      });
      await tx.eventAttendance.updateMany({
        where: { eventId, admissionExpiresAt: { lt: expiresAt } },
        data: { admissionExpiresAt: expiresAt },
      });
    }
    await tx.admissionPolicyChange.create({ data: {
      eventId, actorId, reason: input.reason, details: JSON.parse(JSON.stringify({ before, after: changes, extendExisting: input.extendExisting })),
    } });
    if (input.extendExisting || String(before.admissionOpensAt) !== String(opensAt)
      || String(before.admissionClosesAt) !== String(closesAt) || before.admissionTimeZone !== timeZone) {
      await notifyAttendanceChange(tx, eventId, before.title);
    }
  });
  return getAdmissionPolicy(actorId, eventId);
}

export async function saveAdmissionSession(actorId: string, eventId: string, sessionId: string | null, input: {
  name: string; opens: string; closes: string; ticketTypeIds: string[]; reason: string;
}) {
  if (!await isAdmissionManager(actorId, eventId)) throw new AdmissionAccessDenied("No autorizado.");
  await prisma.$transaction(async tx => {
    await lockAdmissionEvents(tx, [eventId]);
    const event = await tx.event.findUniqueOrThrow({ where: { id: eventId }, select: eventFields });
    if (!event.admissionTimeZone) throw new AdmissionPolicyError("Guarda primero la zona horaria del evento.");
    const { opensAt, closesAt } = parseWindow(input.opens, input.closes, event.admissionTimeZone);
    if (!opensAt || !closesAt || (event.admissionOpensAt && opensAt < event.admissionOpensAt)
      || (event.admissionClosesAt && closesAt > event.admissionClosesAt)) {
      throw new AdmissionPolicyError("La sesión debe estar dentro de la ventana del evento.");
    }
    const types = await tx.eventTicketType.findMany({
      where: { eventId, id: { in: input.ticketTypeIds } }, select: { id: true, admissionSessionId: true },
    });
    if (types.length !== input.ticketTypeIds.length || types.some(type => type.admissionSessionId && type.admissionSessionId !== sessionId)) {
      throw new AdmissionPolicyError("Selecciona tipos del evento que no pertenezcan a otra sesión.");
    }
    const previous = sessionId ? await tx.admissionSession.findFirst({ where: { id: sessionId, eventId }, select: sessionFields }) : null;
    if (sessionId && !previous) throw new AdmissionPolicyError("La sesión no pertenece al evento.");
    const values = { name: input.name, opensAt, closesAt };
    const session = previous
      ? await tx.admissionSession.update({ where: { id: previous.id }, data: values, select: sessionFields })
      : await tx.admissionSession.create({ data: { ...values, eventId }, select: sessionFields });
    await tx.eventTicketType.updateMany({
      where: { eventId, admissionSessionId: session.id, id: { notIn: input.ticketTypeIds } },
      data: { admissionSessionId: null },
    });
    await tx.eventTicketType.updateMany({
      where: { eventId, id: { in: input.ticketTypeIds } }, data: { admissionSessionId: session.id },
    });
    await tx.admissionPolicyChange.create({ data: {
      eventId, actorId, reason: input.reason, details: JSON.parse(JSON.stringify({ previous, session, ticketTypeIds: input.ticketTypeIds })),
    } });
    if (previous && JSON.stringify(previous) !== JSON.stringify(session)) {
      await notifyAttendanceChange(tx, eventId, event.title, session.id);
    }
  });
  return getAdmissionPolicy(actorId, eventId);
}

export function effectiveWindow(event: AdmissionWindow, session?: AdmissionWindow | null): AdmissionWindow {
  const { opensAt, closesAt } = event;
  if (!session) return event;
  return {
    opensAt: !opensAt || (session.opensAt && session.opensAt > opensAt) ? session.opensAt : opensAt,
    closesAt: !closesAt || (session.closesAt && session.closesAt < closesAt) ? session.closesAt : closesAt,
  };
}

export function temporalStatus(expiresAt: Date | null, window: AdmissionWindow, now: Date) {
  if (expiresAt && now >= expiresAt) return "expired";
  if (window.opensAt && now < window.opensAt) return "too_early";
  if (window.closesAt && now >= window.closesAt) return "window_closed";
  return null;
}
