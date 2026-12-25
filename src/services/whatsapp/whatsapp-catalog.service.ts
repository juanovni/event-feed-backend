import { whatsappChatKey } from "./whatsapp-chat-consent.service";
import prisma from "../../prisma/client";
import { CatalogSearchLimitError } from "../event/event-catalog.service";
import { preparePublicAssistantSearch, readPublicAssistantContext, resolvePublicAssistant } from "../assistant/assistant.service";
import { issueWhatsAppCheckoutLinks } from "./whatsapp-checkout-link.service";
import type { CatalogLocation } from "./whatsapp-catalog-filters";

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

async function resolveWhatsAppConversation(sender: string, input: string | CatalogLocation, now: Date, signal: AbortSignal) {
  const classification = process.env.ASSISTANT_AI_WHATSAPP_ENABLED === "true"
    ? await preparePublicAssistantSearch(input, signal) : undefined;
  const contactHash = whatsappChatKey(sender);
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${contactHash}))`;
    const current = await tx.whatsAppCatalogContext.findUnique({
      where: { contactHash, expiresAt: { gt: now } }, select: { filters: true },
    });
    const context = readPublicAssistantContext(current?.filters);
    const result = await resolvePublicAssistant(input, context, undefined, signal, now, tx, classification, "whatsapp");
    const expiresAt = new Date(Date.now() + contextLifetimeMs);
    const filters = JSON.parse(JSON.stringify(result.context));
    await tx.whatsAppCatalogContext.upsert({
      where: { contactHash },
      create: { contactHash, filters, expiresAt },
      update: { filters, expiresAt },
    });
    return result;
  }, { timeout: 7_000 });
}

export async function buildWhatsAppCatalogReply(
  input: string | CatalogLocation, appUrl: URL, inboundMessageId: string, sender: string,
) {
  const now = new Date();
  const signal = AbortSignal.timeout(5_500);
  let result: Awaited<ReturnType<typeof resolveWhatsAppConversation>>;
  try {
    result = await resolveWhatsAppConversation(sender, input, now, signal);
  } catch (error) {
    if (!(error instanceof CatalogSearchLimitError) && !signal.aborted) throw error;
    return `No pude responder ahora. Puedes explorar los eventos: ${new URL("/explorar", appUrl).href}`;
  }

  const { reply, context, matches: events, purchaseGuide } = result;
  const filters = context.filters;
  if ((!reply.cards.length && !result.inventory) || !events.length) {
    const text = [reply.text];
    if (input === "¿Cómo compro una entrada?" && !context.eventSlug) {
      text.push('Escribe "Busco" seguido del nombre del evento para ver localidades y precios.');
    }
    if (reply.suggestions.some(label => ["Guayaquil", "Quito", "Cuenca"].includes(label)) && filters.awaitingLocation) {
      text.push("También puedes compartir tu ubicación actual desde WhatsApp (Adjuntar → Ubicación).");
    }
    for (const action of reply.actions) {
      if (action.kind === "event" && action.slug) {
        const url = new URL(`/p/${encodeURIComponent(action.slug)}`, appUrl);
        const event = events.find(match => match.slug === action.slug);
        if (event) {
          const [token] = await issueWhatsAppCheckoutLinks([event.id], inboundMessageId);
          url.searchParams.set("wa", token);
          text.push(`Ver evento y comprar: ${url.href}`);
        } else {
          text.push(`Ver evento: ${url.href}`);
        }
      } else {
        const path = action.kind === "tickets" || action.kind === "login" ? "/tickets" : "/explorar";
        text.push(`${action.label}: ${new URL(path, appUrl).href}`);
      }
    }
    return text.join("\n");
  }

  const tokens = await issueWhatsAppCheckoutLinks(events.map(event => event.id), inboundMessageId);
  const results = events.map((event, index) => {
    const venue = event.venue?.trim() || event.location.trim();
    const city = event.city?.trim();
    const place = (city && !venue.toLowerCase().includes(city.toLowerCase())
      ? [venue, city].filter(Boolean).join(", ") : venue).slice(0, 180);
    const url = new URL(`/p/${encodeURIComponent(event.slug)}`, appUrl);
    url.searchParams.set("wa", tokens[index]);
    const quantity = result.inventory?.quantity;
    const options = event.options.slice().sort((a, b) => {
      if (quantity) {
        const fitsA = !a.isTable && a.quantity >= quantity;
        const fitsB = !b.isTable && b.quantity >= quantity;
        if (fitsA !== fitsB) return fitsA ? -1 : 1;
      }
      return (a.cents ?? Infinity) - (b.cents ?? Infinity);
    });
    const text = [
      `*${event.title.slice(0, 180)}*`,
      `📍 ${place}${event.distance !== undefined ? ` · ${event.distance.toFixed(1)} km` : ""}`,
      `📅 ${eventDateFormat.format(event.eventDate)}`,
      result.inventory || event.cents === undefined ? "" : event.cents === 0 && !event.hasPaidOption ? "🎟️ Gratis" : `🎟️ Desde ${usd.format(event.cents / 100)} (IVA incluido)`,
      event.options.length ? "\n*Localidades*" : event.cents === 0 ? "🎟️ Asistencia gratuita" : "",
      ...options.slice(0, 4).map(option => [
        "• " + option.name.slice(0, 80), option.cents === undefined ? "Consultar precio" : option.cents === 0 ? "Gratis" : usd.format(option.cents / 100),
        option.quantity === 1 ? "1 disponible" : `${option.quantity} disponibles`, option.capacity ? `${option.capacity} personas por mesa` : "",
        option.location ? option.location.slice(0, 60) : "",
      ].filter(Boolean).join(" · ")),
      result.inventory && event.options.length > 4 ? "Más localidades en la ficha del evento." : "",
      result.inventory && options.some(option => option.cents !== undefined && option.cents > 0) ? "Precios con IVA incluido." : "",
      `\nVer evento y comprar: ${url.href}`,
    ].filter(Boolean).join("\n");
    return { text, event, place, url };
  });
  const text = results.map(result => result.text).join("\n\n");
  if (result.inventory) {
    return [reply.text, text, "La disponibilidad puede cambiar hasta que confirmes."].filter(Boolean).join("\n\n");
  }
  if (purchaseGuide) {
    const free = events.length === 1 && events[0].cents === 0 && !events[0].options.length;
    const steps = free
      ? "*Cómo asistir*\n1. Abre el evento e inicia sesión si se solicita.\n2. Pulsa *Confirmar asistencia*."
      : "*Cómo comprar*\n1. Abre el evento y pulsa *Comprar entrada*. Inicia sesión si se solicita.\n2. Elige localidad y cantidad. Completa tus datos.\n3. Revisa el total y confirma el pago si corresponde.";
    return [text, steps, "Tras la confirmación, abre *Mis entradas*. La disponibilidad puede cambiar."].join("\n\n");
  }
  // Existing templates have fixed parameter slots and cannot represent table capacities.
  if (filters.tableOnly || events.every(event => event.options.length && event.options.every(option => option.isTable))) return text;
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
