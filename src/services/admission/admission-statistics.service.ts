import { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { AdmissionAccessDenied, isAdmissionManager } from "./admission-policy.service";

export function hasFreeAdmission(event: { cost: number; eventTicketTypes: { price: number }[] }) {
  return event.eventTicketTypes.length ? event.eventTicketTypes.some(type => type.price === 0) : event.cost === 0;
}

function tableCapacity(type: { name: string; tableDetails: Prisma.JsonValue }) {
  const details = type.tableDetails;
  if (details && typeof details === "object" && !Array.isArray(details)) {
    const capacity = details.capacity;
    return typeof capacity === "number" && Number.isSafeInteger(capacity) && capacity > 0 ? capacity : null;
  }
  if (!/\bmesas?\b/i.test(type.name)) return undefined;
  const capacity = Number(type.name.match(/\bmesas?\s+para\s+([1-9]\d*)(?:\s+personas?\b|\s*$)/i)?.[1]);
  return Number.isSafeInteger(capacity) ? capacity : null;
}

export async function getAdmissionStatistics(actorId: string, eventId: string) {
  if (!await isAdmissionManager(actorId, eventId)) throw new AdmissionAccessDenied("No autorizado.");
  return prisma.$transaction(async tx => {
    const event = await tx.event.findUniqueOrThrow({
      where: { id: eventId }, select: { cost: true, eventTicketTypes: { select: { id: true, price: true, name: true, tableDetails: true } } },
    });
    const tableTypes = new Map(event.eventTicketTypes.flatMap(type => {
      const capacity = tableCapacity(type);
      return capacity === undefined ? [] : [[type.id, capacity] as const];
    }));
    const isFree = hasFreeAdmission(event);
    const [paid, registrations, activeUnits, results, activeTables] = await Promise.all([
      tx.ticketItem.aggregate({ where: { eventId, ticket: { isPaid: true } }, _sum: { quantity: true } }),
      isFree ? tx.eventAttendance.count({ where: { eventId } }) : 0,
      tx.admissionPass.count({ where: { eventId, redeemedAt: { not: null } } }),
      tx.admissionScan.groupBy({ by: ["result"], where: { eventId }, _count: { _all: true } }),
      tableTypes.size ? tx.admissionPass.groupBy({
        by: ["ticketItemId"], where: {
          eventId, redeemedAt: { not: null }, ticketItem: { eventTicketTypeId: { in: [...tableTypes.keys()] } },
        }, _count: { _all: true },
      }) : [],
    ]);
    const paidUnits = paid._sum.quantity ?? 0;
    // The mixed grant policy is unresolved. Expose observed sources without certifying a combined denominator.
    const requiresEligibilityDecision = isFree && event.eventTicketTypes.some(type => type.price > 0);
    const eligibleUnits = requiresEligibilityDecision ? null : paidUnits + registrations;
    const counts = Object.fromEntries(results.map(result => [result.result, result._count._all]));
    const items = activeTables.length ? await tx.ticketItem.findMany({
      where: { eventId, id: { in: activeTables.flatMap(table => table.ticketItemId ? [table.ticketItemId] : []) } },
      select: { id: true, eventTicketTypeId: true },
    }) : [];
    const capacityByItem = new Map(items.map(item => [item.id, tableTypes.get(item.eventTicketTypeId ?? "")]));
    let tables = 0;
    let totalCapacity = 0;
    let hasMissingCapacity = false;
    for (const row of activeTables) {
      const quantity = row._count._all;
      const capacity = capacityByItem.get(row.ticketItemId ?? "");
      tables += quantity;
      if (capacity == null) hasMissingCapacity = true;
      else totalCapacity += quantity * capacity;
    }
    return {
      updatedAt: new Date(), paidUnits, registrations, eligibleUnits, activeUnits, requiresEligibilityDecision,
      attendanceRate: eligibleUnits ? activeUnits / eligibleUnits : null,
      historicalAdmissions: counts.redeemed ?? 0,
      reversals: counts.reversed ?? 0,
      outcomes: Object.entries(counts).filter(([status]) => status !== "reversed")
        .map(([status, count]) => ({ status, count })).sort((a, b) => a.status.localeCompare(b.status)),
      tables, tableCapacity: tables && !hasMissingCapacity ? totalCapacity : null,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
