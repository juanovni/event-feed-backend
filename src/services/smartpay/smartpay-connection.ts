import { Prisma } from "@prisma/client";
import { smartPayPilotEmail } from "./smartpay-pilot";

export async function lockActiveSmartPayConnection(tx: Prisma.TransactionClient, organizerId: string, connectionId: string) {
  const pilotEmail = smartPayPilotEmail();
  if (pilotEmail === null) return;
  const [connection] = await tx.$queryRaw<{ id: string }[]>`
    SELECT c."id" FROM "SmartPayConnection" c
    JOIN "User" u ON u."id" = c."organizerId"
    WHERE c."id" = ${connectionId} AND c."organizerId" = ${organizerId} AND c."status" = 'ACTIVE'
      AND u."role" = 'publisher'
      ${pilotEmail ? Prisma.sql`AND LOWER(u."email") = ${pilotEmail}` : Prisma.empty}
    FOR SHARE OF c, u
  `;
  return connection;
}

export class SmartPayConnectionUnavailable extends Error {}
