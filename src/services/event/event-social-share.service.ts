import type { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "../../prisma/client";

const codeSchema = z.uuid();

export async function getEventSocialShare(ownerId: string, eventId: string) {
  const event = await prisma.event.findFirst({
    where: {
      id: eventId, publicationStatus: "published",
      OR: [
        { TicketItem: { some: { ticket: { userId: ownerId, isPaid: true } } } },
        {
          EventAttendance: { some: { userId: ownerId } },
          eventTicketTypes: { none: { price: { gt: 0 } } },
        },
      ],
    },
    select: { slug: true, title: true, venue: true, city: true, location: true, eventDate: true, mediaUrl: true, mediaType: true },
  });
  if (!event) return null;

  const link = await prisma.eventSocialShare.upsert({
    where: { ownerId_eventId: { ownerId, eventId } },
    create: { ownerId, eventId }, update: {}, select: { id: true },
  });
  return { code: link.id, event };
}

export async function recordEventSocialShareVisit(eventId: string, code: unknown, visitorId: unknown) {
  const share = codeSchema.safeParse(code);
  const visitor = codeSchema.safeParse(visitorId);
  if (!share.success || !visitor.success) return;
  await prisma.$executeRaw`
    INSERT INTO "EventSocialShareVisit" ("shareId", "visitorId")
    SELECT "id", ${visitor.data} FROM "EventSocialShare"
    WHERE "id" = ${share.data} AND "eventId" = ${eventId}
    ON CONFLICT DO NOTHING
  `;
}

export async function resolveEventSocialShare(
  tx: Prisma.TransactionClient, userId: string, eventId: string, code: unknown,
) {
  const share = codeSchema.safeParse(code);
  if (!share.success) return;
  const link = await tx.eventSocialShare.findUnique({
    where: { id: share.data, eventId, ownerId: { not: userId } }, select: { id: true },
  });
  return link?.id;
}
