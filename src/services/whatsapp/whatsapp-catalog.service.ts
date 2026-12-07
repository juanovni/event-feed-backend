import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { calculateTicketLineAmounts } from "../ticket/ticket-line-amounts";
import { issueWhatsAppCheckoutLinks } from "./whatsapp-checkout-link.service";
import {
  catalogFiltersSchema, interpretCatalogMessage,
  type CatalogFilters, type CatalogLocation,
} from "./whatsapp-catalog-filters";

const eventDateFormat = new Intl.DateTimeFormat("es-EC", {
  dateStyle: "full",
  timeStyle: "short",
  timeZone: "America/Guayaquil",
});
const templateDateFormat = new Intl.DateTimeFormat("es-EC", {
  dateStyle: "full", timeZone: "America/Guayaquil",
});
const templateTimeFormat = new Intl.DateTimeFormat("es-EC", {
  timeStyle: "short", timeZone: "America/Guayaquil",
});
const carouselDateFormat = new Intl.DateTimeFormat("es-EC", {
  day: "numeric", month: "short", timeZone: "America/Guayaquil",
});
const usd = new Intl.NumberFormat("es-EC", { style: "currency", currency: "USD" });
const contextLifetimeMs = 30 * 60 * 1000;

function distanceKm(from: CatalogLocation, latitude: number, longitude: number) {
  const radians = (value: number) => value * Math.PI / 180;
  const a = Math.sin(radians(latitude - from.latitude) / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(latitude))
      * Math.sin(radians(longitude - from.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, a)));
}

function storeFilters(sender: string, input: string | CatalogLocation, now: Date) {
  const contactHash = createHash("sha256").update(sender).digest("hex");
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${contactHash}))`;
    const current = await tx.whatsAppCatalogContext.findUnique({
      where: { contactHash, expiresAt: { gt: now } }, select: { filters: true },
    });
    const previous = catalogFiltersSchema.safeParse(current?.filters);
    const filters = interpretCatalogMessage(input, previous.data ?? {}, now);
    const expiresAt = new Date(now.getTime() + contextLifetimeMs);
    await tx.whatsAppCatalogContext.upsert({
      where: { contactHash },
      create: { contactHash, filters, expiresAt },
      update: { filters, expiresAt },
    });
    return filters;
  });
}

async function findCatalogEvents(filters: CatalogFilters, now: Date) {
  const configuredTax = Number(process.env.TICKET_TAX_RATE);
  const taxRate = process.env.TICKET_TAX_RATE && Number.isFinite(configuredTax) && configuredTax >= 0 && configuredTax <= 1 ? configuredTax : undefined;
  const payableInUsd = process.env.PAYPHONE_CURRENCY === "USD" && taxRate !== undefined;
  if (filters.maxPriceCents !== undefined && !payableInUsd) return null;

  const radius = Number(process.env.WHATSAPP_SEARCH_RADIUS_KM);
  const radiusKm = Number.isFinite(radius) && radius > 0 && radius <= 100 ? radius : 10;
  const coords = filters.coordinates;
  const lowestLatitude = coords ? Math.max(-90, coords.latitude - radiusKm / 110) : undefined;
  const highestLatitude = coords ? Math.min(90, coords.latitude + radiusKm / 110) : undefined;
  const contains = (value: string) => ({ contains: value, mode: "insensitive" } as const);
  const dateFrom = filters.date ? new Date(filters.date.from) : now;
  const activeTicket: Prisma.EventTicketTypeWhereInput = {
    quantity: { gt: 0 },
    price: { gte: 0, ...(filters.maxPriceCents !== undefined ? { lt: (filters.maxPriceCents + 1) / 100 } : {}) },
    OR: [{ validUntil: null }, { validUntil: { gt: now } }],
  };
  const events = await prisma.event.findMany({
    where: {
      publicationStatus: "published",
      eventDate: { gt: now, gte: dateFrom, ...(filters.date ? { lt: new Date(filters.date.until) } : {}) },
      ...(filters.title ? { title: contains(filters.title) } : {}),
      ...(filters.place ? { OR: [
        { city: contains(filters.place) }, { venue: contains(filters.place) },
        { location: contains(filters.place) }, { address: contains(filters.place) },
      ] } : {}),
      ...(filters.category ? { category: { OR: filters.category.map(term => ({ name: contains(term) })) } } : {}),
      ...(coords ? {
        lat: { gte: lowestLatitude, lte: highestLatitude }, log: { not: null },
        NOT: { lat: 0, log: 0 },
      } : {}),
      eventTicketTypes: { some: activeTicket },
    },
    select: {
      id: true, slug: true, title: true, mediaType: true, mediaUrl: true, eventDate: true, city: true, venue: true, location: true, lat: true, log: true,
      eventTicketTypes: { where: activeTicket, orderBy: { price: "asc" }, take: 1, select: { price: true } },
    },
    orderBy: [{ eventDate: "asc" }, { id: "asc" }],
    ...(!coords && filters.maxPriceCents === undefined ? { take: 3 } : {}),
  });

  const matches = events.flatMap(event => {
    const price = event.eventTicketTypes[0]?.price;
    if (price === undefined) return [];
    const amount = payableInUsd ? calculateTicketLineAmounts(price, 1, taxRate) : undefined;
    const cents = amount ? amount.subtotal + amount.tax : undefined;
    if (filters.maxPriceCents !== undefined && (cents === undefined || cents > filters.maxPriceCents)) return [];
    const distance = coords && event.lat !== null && event.log !== null
      ? distanceKm(coords, event.lat, event.log) : undefined;
    if (coords && (distance === undefined || distance > radiusKm)) return [];
    return [{ ...event, cents, distance }];
  });
  if (coords) matches.sort((a, b) => a.distance! - b.distance!);
  return matches.slice(0, 3);
}

export async function buildWhatsAppCatalogReply(
  input: string | CatalogLocation, appUrl: URL, inboundMessageId: string, sender: string,
) {
  const now = new Date();
  const filters = await storeFilters(sender, input, now);
  if (filters.awaitingLocation) {
    return "Puedes compartir tu ubicación actual desde WhatsApp (Adjuntar → Ubicación), o escribir una ciudad, barrio o dirección.";
  }
  if (!filters.place && !filters.coordinates && !filters.title) {
    if (filters.category || filters.date || filters.maxPriceCents !== undefined) {
      return "¿En qué ciudad o barrio quieres buscar? También puedes compartir tu ubicación.";
    }
    return "¡Hola! Puedes buscar por nombre, ciudad o categoría. Por ejemplo: «Conciertos este sábado en Guayaquil por menos de $20».";
  }
  const events = await findCatalogEvents(filters, now);
  if (!events) return "Por ahora no puedo calcular el precio final. Escribe «Nueva búsqueda» para buscar sin presupuesto.";
  if (!events.length) {
    return "No encontré eventos próximos con entradas disponibles para esos filtros. Si escribiste una dirección, prueba con la ciudad o el barrio. También puedes escribir «Nueva búsqueda» para empezar de nuevo.";
  }

  const tokens = await issueWhatsAppCheckoutLinks(events.map(event => event.id), inboundMessageId);
  const results = events.map((event, index) => {
    const place = ([event.venue, event.city].filter(Boolean).join(", ") || event.location).slice(0, 180);
    const url = new URL(`/p/${encodeURIComponent(event.slug)}`, appUrl);
    url.searchParams.set("wa", tokens[index]);
    const text = [
      event.title.slice(0, 180),
      `📍 ${place}${event.distance !== undefined ? ` · ${event.distance.toFixed(1)} km` : ""}`,
      `📅 ${eventDateFormat.format(event.eventDate)}`,
      event.cents === undefined ? "" : event.cents === 0 ? "🎟️ Gratis" : `🎟️ Desde ${usd.format(event.cents / 100)} (IVA incluido)`,
      `Ver evento y comprar: ${url.href}`,
    ].filter(Boolean).join("\n");
    return { text, event, place, url };
  });
  const text = results.map(result => result.text).join("\n\n");
  const carousel = results.length > 1;
  const approvedCardCount = Number(process.env.WHATSAPP_CAROUSEL_TEMPLATE_CARD_COUNT ?? "3");
  if (carousel && results.length !== approvedCardCount) {
    if (process.env.WHATSAPP_CAROUSEL_TEMPLATE_NAME) {
      console.info("Carrusel de WhatsApp omitido: la cantidad de resultados difiere de la plantilla.", {
        results: results.length, approvedCardCount,
      });
    }
    return text;
  }
  const prefix = (carousel
    ? process.env.WHATSAPP_CAROUSEL_TEMPLATE_URL_PREFIX
    : process.env.WHATSAPP_EVENT_TEMPLATE_URL_PREFIX) ?? "https://thenextticket.com/p/";

  const cards = results.flatMap(({ event, place, url }) => {
    const image = event.mediaType === "image" && URL.canParse(event.mediaUrl, appUrl)
      ? new URL(event.mediaUrl, appUrl) : undefined;
    if (!image || image.protocol !== "https:" || !place || event.cents === undefined || event.cents === 0
      || !prefix || !url.href.startsWith(prefix)) return [];

    const price = usd.format(event.cents / 100);
    const time = templateTimeFormat.format(event.eventDate);
    const parameters = carousel
      ? [event.title.slice(0, 180), place, `${carouselDateFormat.format(event.eventDate)} · ${time}`, price]
      : [event.title.slice(0, 180), place, templateDateFormat.format(event.eventDate), time, `${price} (IVA incluido)`];
    return [{
      imageUrl: image.href,
      parameters: parameters.map(value => value.replace(/\s+/g, " ").trim()),
      urlSuffix: url.href.slice(prefix.length),
    }];
  });

  if (cards.length !== results.length) {
    if (carousel && process.env.WHATSAPP_CAROUSEL_TEMPLATE_NAME) {
      console.warn("Carrusel de WhatsApp omitido: resultados incompatibles con la plantilla.", {
        results: results.length, eligibleCards: cards.length,
      });
    }
    return text;
  }
  if (!carousel) return { kind: "event" as const, text, ...cards[0] };

  const cities = [...new Set(events.map(event => event.city?.trim()).filter(Boolean))];
  const place = filters.place ?? (cities.length === 1 ? cities[0] : undefined) ?? "tu zona";
  return { kind: "carousel" as const, text, place: place.replace(/\s+/g, " "), cards };
}
