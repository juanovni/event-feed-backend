import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { hasFreeAdmission } from "./admission-statistics.service";

import { AdmissionAccessDenied, effectiveWindow, isAdmissionManager as isManager, temporalStatus } from "./admission-policy.service";
export { AdmissionAccessDenied } from "./admission-policy.service";

const admissionFields = { admissionOpensAt: true, admissionClosesAt: true, admissionTimeZone: true } as const;

function passTiming(
  event: { admissionOpensAt: Date | null; admissionClosesAt: Date | null; admissionTimeZone: string | null },
  expiresAt: Date | null,
  session?: { name: string; opensAt: Date; closesAt: Date } | null,
) {
  const window = effectiveWindow({ opensAt: event.admissionOpensAt, closesAt: event.admissionClosesAt }, session);
  return { expiresAt, ...window, timeZone: event.admissionTimeZone, sessionName: session?.name ?? null,
    admissionStatus: temporalStatus(expiresAt, window, new Date()) };
}

export async function inviteStaff(actorId: string, eventId: string, email: string) {
  if (!await isManager(actorId, eventId)) throw new Error("No autorizado.");
  if (typeof email !== "string" || !email.trim()) throw new Error("Correo inválido.");
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true } });
  if (!user) throw new Error("La persona debe tener una cuenta registrada.");
  return prisma.eventAccessAssignment.upsert({
    where: { eventId_userId: { eventId, userId: user.id } },
    create: { eventId, userId: user.id },
    update: { status: "pending", revokedAt: null, acceptedAt: null },
    select: { id: true, status: true },
  });
}

export async function listStaff(actorId: string, eventId: string) {
  if (!await isManager(actorId, eventId)) throw new Error("No autorizado.");
  return prisma.eventAccessAssignment.findMany({
    where: { eventId },
    select: { id: true, status: true, user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function revokeStaff(actorId: string, eventId: string, assignmentId: string) {
  if (!await isManager(actorId, eventId)) throw new Error("No autorizado.");
  const result = await prisma.eventAccessAssignment.updateMany({
    where: { id: assignmentId, eventId, status: { in: ["pending", "accepted"] } },
    data: { status: "revoked", revokedAt: new Date() },
  });
  if (!result.count) throw new Error("Asignación no encontrada.");
}

export async function getAssignments(userId: string) {
  return prisma.eventAccessAssignment.findMany({
    where: { userId, status: { in: ["pending", "accepted"] } },
    select: { id: true, status: true, event: { select: { id: true, title: true, eventDate: true, user: { select: { name: true, username: true } } } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function acceptAssignment(userId: string, id: string) {
  const result = await prisma.eventAccessAssignment.updateMany({
    where: { id, userId, status: "pending" },
    data: { status: "accepted", acceptedAt: new Date() },
  });
  if (!result.count) throw new Error("Invitación no encontrada.");
}

export async function listPasses(userId: string, accessId: string) {
  if (accessId.startsWith("attendance-")) {
    const eventId = accessId.slice("attendance-".length);
    const attendance = await prisma.eventAttendance.findUnique({
      where: { userId_eventId: { userId, eventId } },
      include: { event: { select: { title: true, cost: true, ...admissionFields, eventTicketTypes: { select: { price: true } } } } },
    });
    if (!attendance) throw new Error("Acceso no encontrado.");
    if (!hasFreeAdmission(attendance.event)) throw new Error("Acceso no encontrado.");
    await prisma.admissionPass.createMany({
      data: [{ eventId, userId, attendanceId: attendance.id }],
      skipDuplicates: true,
    });
    const passes = await prisma.admissionPass.findMany({
      where: { userId, attendanceId: attendance.id },
      select: { id: true, token: true, redeemedAt: true },
    });
    return passes.map(pass => ({ ...pass, ...passTiming(attendance.event, attendance.admissionExpiresAt) }));
  }
  const ticket = await prisma.ticket.findFirst({
    where: { id: accessId, userId, isPaid: true },
    include: { TicketItem: { include: { event: { select: admissionFields }, admissionSession: true } } },
  });
  if (!ticket) throw new Error("Entrada no encontrada.");
  const data = ticket.TicketItem.flatMap(item => Array.from({ length: item.quantity }, (_, unitIndex) => ({
    eventId: item.eventId, userId, ticketItemId: item.id, unitIndex,
  })));
  if (data.length) await prisma.admissionPass.createMany({ data, skipDuplicates: true });
  const passes = await prisma.admissionPass.findMany({
    where: { userId, refundedAt: null, ticketItemId: { in: ticket.TicketItem.map(item => item.id) } },
    select: { id: true, token: true, redeemedAt: true, unitIndex: true, ticketItemId: true },
    orderBy: [{ ticketItemId: "asc" }, { unitIndex: "asc" }],
  });
  const typeIds = ticket.TicketItem.map(item => item.eventTicketTypeId).filter((id): id is string => id !== null);
  const types = await prisma.eventTicketType.findMany({ where: { id: { in: typeIds } }, select: { id: true, name: true } });
  return passes.map(pass => {
    const item = ticket.TicketItem.find(entry => entry.id === pass.ticketItemId)!;
    return { ...pass, ...passTiming(item.event, item.admissionExpiresAt, item.admissionSession), name: types.find(type => type.id === item.eventTicketTypeId)?.name ?? "Entrada" };
  });
}

async function requireRedeemAccess(actorId: string, eventId: string) {
  const allowed = await isManager(actorId, eventId) || !!await prisma.eventAccessAssignment.findFirst({
    where: { userId: actorId, eventId, status: "accepted" }, select: { id: true },
  });
  if (!allowed) throw new AdmissionAccessDenied("No autorizado.");
}

export async function getAdmissionSchedule(actorId: string, eventId: string) {
  await requireRedeemAccess(actorId, eventId);
  return prisma.admissionSession.findMany({
    where: { eventId }, select: { id: true, name: true }, orderBy: { opensAt: "asc" },
  });
}

async function findReceipt(db: Prisma.TransactionClient, actorId: string, eventId: string, attemptId: string) {
  const scan = await db.admissionScan.findFirst({
    where: { id: attemptId, actorId, eventId },
    select: {
      result: true, receipt: true, reversal: { select: { createdAt: true } },
      pass: { select: { redeemedAt: true, ticketItem: { select: { eventTicketTypeId: true } } } },
    },
  });
  if (!scan) return null;
  if (scan.receipt && typeof scan.receipt === "object" && !Array.isArray(scan.receipt)) {
    return scan.reversal ? { ...scan.receipt, reversedAt: scan.reversal.createdAt } : scan.receipt;
  }
  if (scan.result === "invalid") return { status: "invalid" };
  const typeId = scan.pass?.ticketItem?.eventTicketTypeId;
  const type = typeId ? await db.eventTicketType.findUnique({ where: { id: typeId }, select: { name: true } }) : null;
  return { status: scan.result, redeemedAt: scan.pass?.redeemedAt, ticketName: type?.name ?? "Entrada" };
}

export async function getRedeemReceipt(actorId: string, eventId: string, attemptId: string) {
  await requireRedeemAccess(actorId, eventId);
  return findReceipt(prisma, actorId, eventId, attemptId);
}

export async function redeemPass(actorId: string, eventId: string, token: string, attemptId?: string, sessionId?: string) {
  await requireRedeemAccess(actorId, eventId);
  try {
    return await prisma.$transaction(async tx => {
      if (attemptId) {
        const receipt = await findReceipt(tx, actorId, eventId, attemptId);
        if (receipt) return receipt;
      }
      // Concurrent readers share the policy lock; a policy edit cannot interleave with the decision.
      await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} FOR SHARE`;
      const validToken = typeof token === "string" && /^[0-9a-f-]{36}$/i.test(token);
      // Serialize reads and writes for a single pass with both redemption and reversal.
      if (validToken) await tx.$queryRaw`SELECT "id" FROM "AdmissionPass" WHERE "token" = ${token} AND "eventId" = ${eventId} FOR UPDATE`;
      const pass = validToken
        ? await tx.admissionPass.findUnique({
          where: { token },
          include: {
            event: { select: admissionFields },
            attendance: { select: { admissionExpiresAt: true } },
            ticketItem: { include: { ticket: { select: { isPaid: true } }, admissionSession: true } },
          },
        })
        : null;
      const scan = { id: attemptId ?? randomUUID(), eventId, actorId };
      if (!pass || pass.refundedAt || pass.eventId !== eventId || (pass.ticketItem && !pass.ticketItem.ticket.isPaid)) {
        await tx.admissionScan.create({ data: { ...scan, result: "invalid" } });
        return { status: "invalid" };
      }
      if ((pass.ticketItem?.admissionSessionId ?? null) !== (sessionId ?? null)) {
        const receipt = { status: "wrong_session", sessionName: pass.ticketItem?.admissionSession?.name ?? null };
        await tx.admissionScan.create({ data: { ...scan, passId: pass.id, result: receipt.status, receipt } });
        return receipt;
      }
      const now = new Date();
      const expiresAt = pass.ticketItem?.admissionExpiresAt ?? pass.attendance?.admissionExpiresAt ?? null;
      const window = effectiveWindow({
        opensAt: pass.event.admissionOpensAt, closesAt: pass.event.admissionClosesAt,
      }, pass.ticketItem?.admissionSession);
      const denied = temporalStatus(expiresAt, window, now);
      if (denied) {
        const boundary = denied === "expired" ? expiresAt : denied === "too_early" ? window.opensAt : window.closesAt;
        const receipt = { status: denied, boundary: boundary!.toISOString(), timeZone: pass.event.admissionTimeZone };
        await tx.admissionScan.create({ data: { ...scan, passId: pass.id, result: denied, createdAt: now, receipt } });
        return receipt;
      }
      const changed = await tx.admissionPass.updateMany({
        where: { id: pass.id, redeemedAt: null, refundedAt: null },
        data: { redeemedAt: now, redeemedBy: actorId, activeScanId: scan.id },
      });
      const current = await tx.admissionPass.findUnique({ where: { id: pass.id }, select: { redeemedAt: true } });
      const status = changed.count ? "redeemed" : "already_redeemed";
      const type = pass.ticketItem?.eventTicketTypeId
        ? await tx.eventTicketType.findUnique({ where: { id: pass.ticketItem.eventTicketTypeId }, select: { name: true } })
        : null;
      const receipt = { status, redeemedAt: current?.redeemedAt?.toISOString() ?? null, ticketName: type?.name ?? "Entrada" };
      // Store the outcome so a retry still reports the original decision after the window closes.
      await tx.admissionScan.create({ data: { ...scan, passId: pass.id, result: status, createdAt: now, receipt } });
      return receipt;
    });
  } catch (error) {
    if (attemptId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const receipt = await findReceipt(prisma, actorId, eventId, attemptId);
      if (receipt) return receipt;
    }
    throw error;
  }
}

export async function scanHistory(actorId: string, eventId: string) {
  if (!await isManager(actorId, eventId)) throw new Error("No autorizado.");
  const scans = await prisma.admissionScan.findMany({
    where: { eventId },
    select: {
      id: true, result: true, createdAt: true, reason: true,
      actor: { select: { name: true, username: true } },
      pass: { select: { activeScanId: true } },
      originalScan: { select: { createdAt: true } },
      reversal: { select: { createdAt: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
  });
  return scans.map(({ pass, reversal, originalScan, ...scan }) => ({
    ...scan,
    canReverse: scan.result === "redeemed" && pass?.activeScanId === scan.id,
    reversedAt: reversal?.createdAt,
    originalAt: originalScan?.createdAt,
  }));
}

const assistantEventFields = {
  title: true, slug: true, eventDate: true, cost: true, ...admissionFields,
  eventTicketTypes: { select: { price: true } },
} as const;

type ReadPass = { redeemedAt: Date | null; refundedAt: Date | null };

function summarizeAccessUnits(
  quantity: number, passes: ReadPass[],
  event: Parameters<typeof passTiming>[0],
  expiresAt: Date | null,
  session?: Parameters<typeof passTiming>[2],
) {
  const timing = passTiming(event, expiresAt, session);
  const counts = { available: 0, redeemed: 0, refunded: 0, expired: 0, too_early: 0, window_closed: 0, not_issued: Math.max(0, quantity - passes.length) };
  for (const pass of passes) {
    const status = pass.refundedAt ? "refunded" : pass.redeemedAt ? "redeemed" : timing.admissionStatus ?? "available";
    counts[status]++;
  }
  return { quantity, counts, expiresAt: timing.expiresAt?.toISOString() ?? null,
    opensAt: timing.opensAt?.toISOString() ?? null, closesAt: timing.closesAt?.toISOString() ?? null,
    timeZone: timing.timeZone, sessionName: timing.sessionName };
}

export async function getAssistantAccesses(userId: string, filter: { resourceId?: string; upcoming?: boolean; eventSlug?: string }) {
  const attendanceOnly = filter.resourceId?.startsWith("attendance-") ?? false;
  const eventWhere: Prisma.EventWhereInput = {
    ...(filter.upcoming ? { eventDate: { gt: new Date() } } : {}),
    ...(filter.eventSlug ? { slug: filter.eventSlug } : {}),
  };
  const ticketWhere: Prisma.TicketWhereInput = {
    userId, isPaid: true,
    ...(filter.resourceId ? { id: filter.resourceId } : {}),
    ...(filter.upcoming || filter.eventSlug ? { TicketItem: { some: { event: eventWhere } } } : {}),
  };
  const [tickets, attendances] = await Promise.all([
    attendanceOnly ? [] : prisma.ticket.findMany({
      where: ticketWhere,
      select: {
        id: true, createdAt: true,
        TicketItem: { where: { event: eventWhere }, orderBy: { id: "asc" }, select: {
          quantity: true, admissionExpiresAt: true, event: { select: assistantEventFields },
          admissionSession: { select: { name: true, opensAt: true, closesAt: true } },
          passes: { where: { userId }, select: { redeemedAt: true, refundedAt: true } },
        } },
      },
      take: 6, orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }),
    filter.resourceId && !attendanceOnly ? [] : prisma.eventAttendance.findMany({
      where: {
        userId, ...(attendanceOnly ? { eventId: filter.resourceId!.slice("attendance-".length) } : {}),
        event: eventWhere,
      },
      select: {
        eventId: true, createdAt: true, admissionExpiresAt: true,
        event: { select: assistantEventFields },
        pass: { select: { userId: true, redeemedAt: true, refundedAt: true } },
      },
      take: 6, orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    }),
  ]);
  const accesses = [
    ...tickets.flatMap(ticket => ticket.TicketItem.map(item => ({
      kind: "access" as const, title: item.event.title, date: item.event.eventDate.toISOString(),
      sortDate: ticket.createdAt,
      ...summarizeAccessUnits(item.quantity, item.passes, item.event, item.admissionExpiresAt, item.admissionSession),
      action: { kind: "ticket" as const, accessId: ticket.id, label: "Ver entrada" },
    }))),
    ...attendances.filter(attendance => hasFreeAdmission(attendance.event)).map(attendance => ({
      kind: "access" as const, title: attendance.event.title, date: attendance.event.eventDate.toISOString(),
      sortDate: attendance.createdAt,
      ...summarizeAccessUnits(1, attendance.pass?.userId === userId ? [attendance.pass] : [], attendance.event, attendance.admissionExpiresAt),
      action: { kind: "ticket" as const, accessId: "attendance-" + attendance.eventId, label: "Ver acceso" },
    })),
  ].sort((a, b) => +b.sortDate - +a.sortDate);
  return { items: accesses.slice(0, 5).map(({ sortDate, ...item }) => item), more: accesses.length > 5 };
}
