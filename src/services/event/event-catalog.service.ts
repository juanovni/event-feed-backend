import type { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { isTicketOnSale, ticketTaxRateFromConfig } from "../ticket/ticket-line-amounts";
import { publishedTicketAmounts, readUnifiedPricing } from "../payment/unified-pricing.service";

type CatalogLocation = { latitude: number; longitude: number };
type CatalogFilters = {
  title?: string; place?: string; category?: string[];
  date?: { from: string; until: string }; maxPriceCents?: number;
  coordinates?: CatalogLocation;
  eventSlug?: string;
  tableOnly?: boolean;
  ticketName?: string;
  keyword?: string;
};

function distanceKm(from: CatalogLocation, latitude: number, longitude: number) {
  const radians = (value: number) => value * Math.PI / 180;
  const a = Math.sin(radians(latitude - from.latitude) / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(latitude))
      * Math.sin(radians(longitude - from.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, a)));
}

const catalogSelect = {
  id: true, slug: true, title: true, mediaType: true, mediaUrl: true, eventDate: true,
  city: true, venue: true, location: true, lat: true, log: true, currency: true,
  unifiedPricing: true, cost: true,
  eventTicketTypes: { select: { id: true, name: true, price: true, quantity: true, validUntil: true, tableDetails: true } },
} satisfies Prisma.EventSelect;

type CatalogEvent = Prisma.EventGetPayload<{ select: typeof catalogSelect }>;
type CatalogOption = { id: string; name: string; cents: number | undefined; quantity: number; capacity: number | null; location: string | null; isTable: boolean };
type CatalogMatch = Omit<CatalogEvent, "eventTicketTypes" | "unifiedPricing"> & { cents: number | undefined; distance: number | undefined; hasPaidOption: boolean; options: CatalogOption[] };

function tableDetails(ticket: CatalogEvent["eventTicketTypes"][number]) {
  const details = ticket.tableDetails;
  const object = details && typeof details === "object" && !Array.isArray(details) ? details : null;
  const capacity = object && typeof object.capacity === "number" && Number.isSafeInteger(object.capacity) && object.capacity > 0 ? object.capacity : null;
  const location = object && typeof object.location === "string" ? object.location : null;
  return { isTable: Boolean(object) || /\bmesas?\b/i.test(ticket.name), capacity, location };
}

export class CatalogSearchLimitError extends Error {}

export async function findCatalogEvents(filters: CatalogFilters, now: Date, limits?: { maxPages: number; signal?: AbortSignal; db?: Prisma.TransactionClient }) {
  const taxRate = ticketTaxRateFromConfig();
  const payableInUsd = process.env.PAYPHONE_CURRENCY === "USD" && taxRate !== undefined;
  if (filters.maxPriceCents !== undefined && !payableInUsd) return null;

  const radius = Number(process.env.WHATSAPP_SEARCH_RADIUS_KM);
  const radiusKm = Number.isFinite(radius) && radius > 0 && radius <= 100 ? radius : 10;
  const coords = filters.coordinates;
  const contains = (value: string) => ({ contains: value, mode: "insensitive" } as const);
  const dateFrom = filters.date ? new Date(filters.date.from) : now;
  const keyword = filters.keyword?.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const budget = filters.maxPriceCents;
  const activeTicket: Prisma.EventTicketTypeWhereInput = {
    quantity: { gt: 0 }, price: { gte: 0 },
    OR: [{ validUntil: null }, { validUntil: { gt: now } }],
  };
  const where: Prisma.EventWhereInput = {
    publicationStatus: "published", pastEventArchive: false,
    eventDate: { gt: now, gte: dateFrom, ...(filters.date ? { lt: new Date(filters.date.until) } : {}) },
    AND: [
      { OR: [{ eventTicketTypes: { some: activeTicket } }, { eventTicketTypes: { none: {} }, cost: 0 }] },
      ...(filters.title ? [{ title: contains(filters.title) }] : []),
      ...(filters.eventSlug ? [{ slug: filters.eventSlug }] : []),
      ...(filters.keyword ? [{ OR: [{ title: contains(filters.keyword) }, { description: contains(filters.keyword) }, { title: contains(keyword ?? filters.keyword) }, { description: contains(keyword ?? filters.keyword) }] }] : []),
      ...(filters.place ? [{ OR: [
        { city: contains(filters.place) }, { venue: contains(filters.place) },
        { location: contains(filters.place) }, { address: contains(filters.place) },
      ] }] : []),
      ...(filters.category ? [{ category: { OR: filters.category.map(term => ({ name: contains(term) })) } }] : []),
      ...(coords ? [{
        lat: { gte: Math.max(-90, coords.latitude - radiusKm / 110), lte: Math.min(90, coords.latitude + radiusKm / 110) },
        log: { not: null }, NOT: { lat: 0, log: 0 },
      }] : []),
    ],
  };

  // Scan ordered pages so unavailable/over-budget events cannot hide later eligible results.
  const matches: CatalogMatch[] = [];
  const pageSize = 100;
  let cursor: string | undefined;
  let pages = 0;
  while (true) {
    if (limits?.signal?.aborted || (limits && pages >= limits.maxPages)) throw new CatalogSearchLimitError();
    pages++;
    const events: CatalogEvent[] = await (limits?.db ?? prisma).event.findMany({
      where, select: catalogSelect, orderBy: [{ eventDate: "asc" }, { id: "asc" }],
      take: pageSize, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const event of events) {
      const { eventTicketTypes, unifiedPricing, ...summary } = event;
      const pricing = readUnifiedPricing(unifiedPricing);
      const freeAttendance = !filters.tableOnly && !filters.ticketName && eventTicketTypes.length === 0 && event.cost === 0;
      const options = eventTicketTypes.flatMap(ticket => {
        if (!isTicketOnSale(ticket, now)) return [];
        const table = tableDetails(ticket);
        if (filters.tableOnly && !table.isTable) return [];
        if (filters.ticketName && !ticket.name.toLocaleLowerCase("es").includes(filters.ticketName.toLocaleLowerCase("es"))) return [];
        const line = pricing || taxRate !== undefined ? publishedTicketAmounts(ticket, pricing, 1, taxRate ?? 0) : null;
        if (pricing && !line) return [];
        const cents = line && payableInUsd && (!pricing || pricing.currency === "USD") ? line.subtotal + line.tax : undefined;
        return [{ id: ticket.id, name: ticket.name, quantity: ticket.quantity, cents, ...table }];
      });
      const amounts = options.flatMap(option => option.cents === undefined ? [] : [option.cents]);
      if (!freeAttendance && !options.length) continue;
      const cents = freeAttendance ? 0 : amounts.length ? Math.min(...amounts) : undefined;
      if (filters.maxPriceCents !== undefined && (cents === undefined || cents > filters.maxPriceCents)) continue;
      const distance = coords && event.lat !== null && event.log !== null
        ? distanceKm(coords, event.lat, event.log) : undefined;
      if (coords && (distance === undefined || distance > radiusKm)) continue;
      matches.push({
        ...summary, cents, distance, hasPaidOption: amounts.some(amount => amount > 0),
        options: budget === undefined ? options : options.filter(option => option.cents !== undefined && option.cents <= budget),
      });
      if (!coords && matches.length === 3) return matches;
      if (coords) {
        matches.sort((a, b) => a.distance! - b.distance!);
        if (matches.length > 3) matches.pop();
      }
    }
    if (events.length < pageSize) return matches;
    cursor = events[events.length - 1].id;
  }
}
