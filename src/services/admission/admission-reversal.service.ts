import type { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { AdmissionAccessDenied, isAdmissionManager } from "./admission-policy.service";

export class AdmissionReversalError extends Error {
  constructor(readonly status: 404 | 409, message: string) {
    super(message);
  }
}

const reversalFields = {
  id: true, originalScanId: true, reason: true, createdAt: true,
  actor: { select: { id: true, name: true, username: true } },
} as const;

function findReversal(db: Prisma.TransactionClient, eventId: string, scanId: string) {
  return db.admissionScan.findFirst({
    where: { eventId, originalScanId: scanId, result: "reversed" },
    select: reversalFields,
  });
}

export async function getAdmissionReversal(actorId: string, eventId: string, scanId: string) {
  if (!await isAdmissionManager(actorId, eventId)) throw new AdmissionAccessDenied("No autorizado.");
  return findReversal(prisma, eventId, scanId);
}

export async function reverseAdmission(actorId: string, eventId: string, scanId: string, reason: string) {
  if (!await isAdmissionManager(actorId, eventId)) throw new AdmissionAccessDenied("No autorizado.");
  return prisma.$transaction(async tx => {
    const previous = await findReversal(tx, eventId, scanId);
    if (previous) return previous;

    // Use the same event → pass lock order as redemption, including across a policy edit.
    await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} FOR SHARE`;
    const original = await tx.admissionScan.findFirst({
      where: { id: scanId, eventId, result: "redeemed" },
      select: { passId: true, event: { select: { admissionOpensAt: true, admissionClosesAt: true, endDate: true } } },
    });
    if (!original?.passId) throw new AdmissionReversalError(404, "No se encontró el canje para revertir.");
    await tx.$queryRaw`SELECT "id" FROM "AdmissionPass" WHERE "id" = ${original.passId} FOR UPDATE`;
    const confirmed = await findReversal(tx, eventId, scanId);
    if (confirmed) return confirmed;

    const now = new Date();
    const opensAt = original.event.admissionOpensAt;
    const closesAt = original.event.admissionClosesAt ?? original.event.endDate;
    if ((opensAt && now < opensAt) || (closesAt && now >= closesAt)) {
      throw new AdmissionReversalError(409, "La reversión solo está disponible durante la operación del evento.");
    }
    const updated = await tx.admissionPass.updateMany({
      where: { id: original.passId, eventId, activeScanId: scanId, redeemedAt: { not: null } },
      data: { redeemedAt: null, redeemedBy: null, activeScanId: null },
    });
    if (!updated.count) throw new AdmissionReversalError(409, "El canje seleccionado ya no es el ingreso vigente.");
    return tx.admissionScan.create({
      data: { eventId, actorId, passId: original.passId, originalScanId: scanId, result: "reversed", createdAt: now, reason },
      select: reversalFields,
    });
  });
}
