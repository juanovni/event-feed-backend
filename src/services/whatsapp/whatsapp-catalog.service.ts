import type { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { issueWhatsAppCheckoutLinks } from "./whatsapp-checkout-link.service";

const eventDateFormat = new Intl.DateTimeFormat("es-EC", {
  dateStyle: "full",
  timeStyle: "short",
  timeZone: "America/Guayaquil",
});

export async function buildWhatsAppCatalogReply(text: string, appUrl: URL, inboundMessageId: string) {
  const normalized = text.trim().replace(/[¿?¡!]+/g, "").slice(0, 150);
  if (/\b(cerca de m[ií]|cercanos)\b/iu.test(normalized)) {
    return "¿En qué ciudad o barrio quieres buscar eventos?";
  }

  const location = normalized.match(/^(?:eventos|planes|qu[eé] (?:eventos|planes) hay)\s+en\s+(.+)$/iu)?.[1]?.trim();
  const title = normalized.replace(/^(?:busco|buscar|quiero ver)\s+(?:el evento\s+)?/iu, "").trim();
  if (!location && (!title || /^(hola|buenas( tardes| noches)?|buenos d[ií]as|eventos|planes|qu[eé] (?:eventos|planes) hay.*)$/iu.test(title))) {
    return "¡Hola! Dime en qué ciudad quieres buscar o escribe el nombre del evento. Por ejemplo: «Eventos en Guayaquil».";
  }

  const textFilter = { contains: location ?? title, mode: "insensitive" } as const;
  const match: Prisma.EventWhereInput = location
    ? { OR: [{ city: textFilter }, { venue: textFilter }, { location: textFilter }, { address: textFilter }] }
    : { title: textFilter };
  const now = new Date();
  const events = await prisma.event.findMany({
    where: {
      ...match,
      publicationStatus: "published",
      eventDate: { gt: now },
      eventTicketTypes: {
        some: { quantity: { gt: 0 }, price: { gte: 0 }, OR: [{ validUntil: null }, { validUntil: { gt: now } }] },
      },
    },
    select: { id: true, title: true, slug: true, eventDate: true, city: true, venue: true, location: true },
    orderBy: [{ eventDate: "asc" }, { id: "asc" }],
    take: 3,
  });

  if (!events.length) return "No encontré eventos próximos con entradas disponibles. Prueba con otra ciudad o con el nombre del evento.";

  const tokens = await issueWhatsAppCheckoutLinks(events.map(event => event.id), inboundMessageId);
  return events.map((event, index) => {
    const place = [event.venue, event.city].filter(Boolean).join(", ") || event.location;
    const url = new URL(`/p/${encodeURIComponent(event.slug)}`, appUrl);
    url.searchParams.set("wa", tokens[index]);
    return `${event.title}\n📍 ${place}\n📅 ${eventDateFormat.format(event.eventDate)}\nVer evento y comprar: ${url.href}`;
  }).join("\n\n");
}
