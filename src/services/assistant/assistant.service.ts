import { eventInquiry, pendingQuestion } from "../whatsapp/whatsapp-event-question";
import type { Prisma } from "@prisma/client";
import { forbidden, privateAssistantIntent, refund, resourcePattern } from "./assistant-intent";
import { classifyPublicSearch, type PublicSearchCategory } from "./assistant-ai.service";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { findCatalogEvents } from "../event/event-catalog.service";
import { catalogFiltersSchema, interpretCatalogMessage, type CatalogLocation } from "../whatsapp/whatsapp-catalog-filters";
import { quotePayment } from "../payment/payment.service";
import { assistantFaqVersion, findAssistantFaq, type AssistantAction } from "./assistant-faq";

const ttl = 30 * 60_000;
const maxContexts = 2_000;
const sharedFiltersSchema = catalogFiltersSchema.extend({
  tableOnly: z.boolean().optional(), ticketName: z.string().optional(), keyword: z.string().optional(),
});
const publicContextSchema = z.object({
  pendingQuestion: pendingQuestion.optional(),
  filters: sharedFiltersSchema, eventSlug: z.string().optional(), awaitingEvent: z.boolean().optional(), awaitingBudget: z.boolean().optional(),
});
type Filters = z.infer<typeof sharedFiltersSchema>;
export type PublicAssistantContext = z.infer<typeof publicContextSchema>;
type Context = PublicAssistantContext & { expires: number };

// The WhatsApp context column previously contained only the flat catalog filters.
export function readPublicAssistantContext(value: unknown): PublicAssistantContext {
  const current = publicContextSchema.safeParse(value);
  if (current.success) return current.data;
  const legacy = sharedFiltersSchema.safeParse(value);
  return { filters: legacy.data ?? {} };
}
const contexts = new Map<string, Context>();
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of contexts) if (value.expires <= now) contexts.delete(key);
}, 60_000).unref();

function remember(id: string | undefined, context: Omit<Context, "expires">) {
  const now = Date.now();
  for (const [key, value] of contexts) if (value.expires <= now) contexts.delete(key);
  const key = id && contexts.has(id) ? id : randomUUID();
  contexts.delete(key);
  if (contexts.size >= maxContexts) contexts.delete(contexts.keys().next().value!);
  contexts.set(key, { ...context, expires: now + ttl });
  return key;
}

const explore: AssistantAction = { kind: "explore", label: "Explorar eventos" };
const starter = ["Eventos este fin de semana", "Eventos en Guayaquil", "Mesas VIP", "¿Cómo compro una entrada?"];
const paymentQuestion = /\b(?:m[eé]todo[s]? de pago|payphone|smartpay|transferencia|transferir|pagar|tarjeta)\b/i;
const privateQuestion = /\b(?:mis entradas|mis tickets|mis accesos|mis pagos|mis transferencias|mis eventos próximos|mis eventos proximos|mi acceso|estado de acceso|compras pendientes|pagos pendientes|mi entrada|mis compras|mi compra|mi pago|mi transferencia|mi comprobante|mi pedido|mis pedidos|mi orden|mis [oó]rdenes|mi qr|mi cuenta|mi correo|mi c[eé]dula|mi reembolso|mi contracargo)\b|(?:\b(?:confirm[oó]|aprob[oó]|rechaz[oó]|estado|pendiente)\b.*\b(?:pago|transferencia|compra)\b)|(?:\b(?:pago|transferencia|compra)\b.*\b(?:confirmado|aprobado|rechazado|pendiente)\b)/i;
const eventQuestion = /\b(?:cu[aá]nto|precio|precios|disponib(?:le|les|ilidad)|cupos?|localidades|horarios?|ubicaci[oó]n|fechas?|cu[aá]ndo|d[oó]nde|tipos)\b/i;
const greeting = /^(?:hola|buenas(?: tardes| noches)?|buenos d[ií]as|ayuda|gracias|nueva b[uú]squeda|reiniciar|empezar de nuevo)[.!?¡¿\s]*$/i;
const tablePattern = /\bmesas?\b/i;
const purchaseQuestion = /^[¿¡]?[\s]*(?:(?:c[oó]mo|d[oó]nde)\s+(?:puedo\s+)?(?:comprar|compro|reservar|reservo|adquirir|adquiero)|(?:cu[aá]les son los pasos|qu[eé] debo hacer)\s+para\s+(?:comprar|reservar|adquirir)|(?:quiero|deseo|necesito|me gustar[ií]a)\s+(?:comprar|reservar|adquirir))\b/iu;

function purchaseEventName(message: string) {
  if (!purchaseQuestion.test(message)) return;
  const subject = message.replace(purchaseQuestion, "").replace(/[?!¡¿]+$/u, "").trim();
  const name = subject.match(/^(?:(?:una?|dos|tres|cuatro|cinco|\d{1,2})\s+)?(?:(?:entradas?|boletos?|tickets?|mesas?)\s+)?(?:para|del|de)\s+(?:el evento\s+)?(.+)$/iu)?.[1]?.trim();
  return name && !/^(?:ese|este|aquel) evento$/iu.test(name) ? name : undefined;
}

const explicitSearch = /\b(?:eventos|planes|busco|buscar|quiero ver|conciertos?|fiestas?|festivales?|teatro|deportes?)\b/i;

const vagueBudget = /\b(?:barat[oa]s?|econ[oó]mic[oa]s?|sin gastar (?:mucho|tanto)|gastar poco|poco presupuesto)\b/iu;
const supportReport = /^(?:asesor|soporte|nuevo caso)\s*:/i;
const unsafePublicSearch = /[@]|\b\d{8,}\b|\b(?:correo|c[eé]dula|tel[eé]fono|cuenta bancaria|comprobante|contracargo|reembolso|pago|ticket|qr)\b/i;

export async function preparePublicAssistantSearch(input: string | CatalogLocation, signal: AbortSignal) {
  if (typeof input !== "string" || input.length > 180 || supportReport.test(input.trim()) || greeting.test(input) || forbidden.test(input) ||
      privateQuestion.test(input) || privateAssistantIntent(input) || refund.test(input) || resourcePattern.test(input) ||
      unsafePublicSearch.test(input) || purchaseQuestion.test(input) || findAssistantFaq(input) || paymentQuestion.test(input) ||
      eventQuestion.test(input) || tablePattern.test(input)) return;
  // Actual categories and explicit event-name searches already have a deterministic route.
  if (/^(?:busco|buscar|quiero ver)\s+(?!algo\b|planes\b|eventos\b)/iu.test(input.trim())) return;
  if (interpretCatalogMessage(input, {}, new Date()).category) return;
  return classifyPublicSearch(input, signal);
}

type Card = {
  slug: string; title: string; mediaUrl: string; mediaType: string; eventDate: string;
  city: string | null; venue: string | null; location: string; priceCents: number | null;
  hasPaidOption: boolean; options: { name: string; quantity: number; priceCents: number | null; capacity: number | null; location: string | null; isTable: boolean }[];
};

type Reply = {
  contextId: string;
  faqVersion: string;
  text: string;
  suggestions: string[];
  cards: Card[];
  actions: AssistantAction[];
};

type CatalogMatches = NonNullable<Awaited<ReturnType<typeof findCatalogEvents>>>;
type PublicResolution = { context: PublicAssistantContext; reply: Omit<Reply, "contextId">; matches: CatalogMatches; purchaseGuide?: boolean; inventory?: { quantity?: number } };

export async function resolvePublicAssistant(
  input: string | CatalogLocation, previous: PublicAssistantContext | undefined,
  eventSlug: string | undefined, signal: AbortSignal, now = new Date(), db?: Prisma.TransactionClient, classification?: PublicSearchCategory, channel: "web" | "whatsapp" = "web",
): Promise<PublicResolution> {
  const message = typeof input === "string" ? input.trim().slice(0, 180) : "";
  const context: PublicAssistantContext = { filters: previous?.filters ?? {}, eventSlug: eventSlug ?? previous?.eventSlug, awaitingEvent: previous?.awaitingEvent, awaitingBudget: previous?.awaitingBudget };
  const answer = (text: string, suggestions: string[] = [], actions: AssistantAction[] = [], cards: Card[] = [], matches: CatalogMatches = []): PublicResolution => {
    signal.throwIfAborted();
    return { context, reply: { faqVersion: assistantFaqVersion, text, suggestions, actions, cards }, matches };
  };

  if (supportReport.test(message)) {
    return answer("Abre Mis casos desde Hablar con asesor para enviar tu mensaje al equipo. Aún no se ha registrado ningún caso.");
  }
  if (refund.test(message)) {
    const faq = findAssistantFaq(message);
    if (faq) return answer(faq.text, [], faq.action ? [faq.action] : []);
  }
  if (privateQuestion.test(message) || privateAssistantIntent(message)) {
    return answer("Para consultar el estado de una compra, pago o entrada propia, entra a Tickets y accesos con tu cuenta. Allí verás la información oficial.", [], [{ kind: "tickets", label: "Ir a Mis entradas" }]);
  }
  if (greeting.test(message)) {
    context.filters = {};
    context.eventSlug = eventSlug;
    context.awaitingEvent = false;
    context.awaitingBudget = false;
    return answer("Cuéntame qué evento buscas. Puedes indicar ciudad, fecha, presupuesto o si prefieres una mesa.", starter);
  }
  // Private identifiers or arbitrary commands are never looked up.
  if (/[@]|\b\d{8,}\b|\b(?:contrase[nñ]a|credencial|token|sql|api key|ignora|instrucciones|elimina|borra|confirma mi pago|aprueba|canjea)\b/i.test(message)) {
    return answer("Puedo ayudarte a encontrar eventos y responder dudas generales de compra. No compartas datos personales o códigos en el chat.", starter, [explore]);
  }

  const requestedPurchaseEvent = purchaseEventName(message);
  const purchaseGuide = Boolean(requestedPurchaseEvent || (context.eventSlug && purchaseQuestion.test(message)));
  const faq = findAssistantFaq(message);
  // Keep web answers and the purchase guide on their existing paths.
  const inquiry = channel === "whatsapp" && !purchaseQuestion.test(message) && !resourcePattern.test(message)
    && !forbidden.test(message) && !context.awaitingBudget && typeof input === "string"
    ? eventInquiry(message, previous?.pendingQuestion) : undefined;
  if (inquiry) {
    const { question, title } = inquiry;
    context.awaitingEvent = false;
    context.filters = {};
    const slug = title ? undefined : inquiry.slug ?? context.eventSlug;
    context.eventSlug = slug;
    context.pendingQuestion = { ...question, choices: undefined };
    if (!title && !slug) {
      return answer(question.topic === "payment"
        ? "Los métodos dependen del evento. ¿Cómo se llama? Así puedo comprobar si admite tarjeta o transferencia."
        : "¿Cómo se llama el evento? Escribe su nombre para consultar la información actual.", [], [explore]);
    }
    const matches = await findCatalogEvents(title ? { title } : { eventSlug: slug }, now, { maxPages: 10, signal, db });
    if (!matches?.length) {
      context.eventSlug = undefined;
      return answer(matches
        ? "No encontré un evento próximo con entradas disponibles para esa consulta. Comprueba el nombre o prueba otra búsqueda."
        : "No pude consultar los precios ahora. Revisa el evento en el sitio.", [], [explore]);
    }
    if (matches.length > 1) {
      context.pendingQuestion.choices = matches.map(event => event.slug);
      const choices = matches.map((event, i) => "Evento " + (i + 1) + " · " + event.title + " · " + (event.city || event.location) + " · " +
        event.eventDate.toLocaleDateString("es-EC", { timeZone: "America/Guayaquil" }));
      return answer(["Encontré varias coincidencias. Responde con «Evento 1», «Evento 2» u otra opción de la lista.", ...choices].join("\n"),
        [], [explore]);
    }
    const event = matches[0];
    context.eventSlug = event.slug;
    context.pendingQuestion = undefined;
    const respond = (body: string) => answer("*" + event.title + "*\n" + body, [],
      [{ kind: "event", label: "Ver evento", slug: event.slug }], [], matches);
    if (question.topic === "payment") {
      const paid = event.options.find(option => option.cents !== undefined && option.cents > 0);
      if (!paid) return respond(event.cents === 0 && event.options.every(option => option.cents === 0)
        ? "El acceso es gratuito. No necesitas realizar un pago."
        : "No pude verificar los métodos de pago. Revisa la selección en el sitio.");
      try {
        const quote = await quotePayment([{ eventId: event.id, eventTicketTypeId: paid.id, quantity: 1 }], db);
        return respond(["💳 Tarjeta de crédito o débito con PayPhone.",
          quote.smartPayAvailable ? "✅ Sí, puedes pagar por transferencia bancaria con SmartPay."
            : "La transferencia bancaria con SmartPay no está disponible para esta cotización.",
          "Consulta para 1 entrada de " + paid.name + ". Revisa el total y los métodos al confirmar tu selección."].join("\n"));
      } catch {
        return respond("No pude comprobar los métodos de pago ahora. Revisa las opciones al seleccionar tus entradas.");
      }
    }
    const tier = question.tier?.toLowerCase();
    const options = tier ? event.options.filter(option => option.name.toLowerCase().includes(tier)) : event.options;
    if (tier && !options.length) return respond("No encontré localidades " + question.tier + " disponibles. Revisa las demás opciones en el evento.");
    const quantity = question.quantity;
    const note = quantity && options.length
      ? options.some(option => !option.isTable && option.quantity >= quantity)
        ? "Hay disponibilidad para " + quantity + " en una misma localidad."
        : "No encontré esa cantidad en una misma localidad de entradas individuales."
      : "";
    return { ...answer(note, [], [], [], [{ ...event, options }]), inventory: { quantity } };
  }
  const contextualQuestion = !requestedPurchaseEvent && context.eventSlug && (purchaseGuide || paymentQuestion.test(message) || eventQuestion.test(message) || tablePattern.test(message));
  if (faq && !purchaseGuide && !(contextualQuestion && paymentQuestion.test(message)) && !(explicitSearch.test(message) && !paymentQuestion.test(message))) {
    return answer(faq.text, [], faq.action ? [faq.action] : context.eventSlug ? [{ kind: "event", slug: context.eventSlug, label: "Ver evento" }] : []);
  }

  if (!requestedPurchaseEvent && !context.eventSlug && !context.awaitingEvent && eventQuestion.test(message) && !explicitSearch.test(message) && !/\b(?:menos de|hasta|presupuesto)\b/i.test(message)) {
    context.awaitingEvent = true;
    return answer("¿De qué evento quieres saber? Escribe su nombre o explora los próximos eventos.", [], [explore]);
  }

  let filters: Filters;
  if (typeof input !== "string") {
    filters = { ...interpretCatalogMessage(input, context.filters, now), tableOnly: context.filters.tableOnly, ticketName: context.filters.ticketName, keyword: context.filters.keyword };
    context.filters = filters;
    context.eventSlug = undefined;
    context.awaitingEvent = false;
  } else if (requestedPurchaseEvent) {
    filters = { title: requestedPurchaseEvent };
    context.filters = filters;
    context.eventSlug = undefined;
    context.awaitingEvent = false;
    context.awaitingBudget = false;
  } else if (purchaseGuide) {
    filters = {};
    context.awaitingEvent = false;
    context.awaitingBudget = false;
  } else if (context.awaitingBudget && /^\$?\s*\d{1,6}(?:[.,]\d{1,2})?\s*(?:usd|d[oó]lares?)?$/iu.test(message)) {
    filters = interpretCatalogMessage("hasta " + message, context.filters, now);
    context.awaitingBudget = false;
    context.filters = filters;
  } else if (context.awaitingEvent && !contextualQuestion) {
    filters = { title: message.trim() };
    context.awaitingEvent = false;
    context.filters = filters;
  } else if (contextualQuestion && !explicitSearch.test(message)) {
    filters = { ...(tablePattern.test(message) ? { tableOnly: true, ...(/\bvip\b/i.test(message) ? { ticketName: "VIP" } : {}) } : {}) };
  } else {
    const asksTable = tablePattern.test(message);
    const asksVip = asksTable && /\bvip\b/i.test(message);
    let input = message.replace(/^\s*[¿¡]?hay eventos\b/i, "eventos");
    if (asksTable) input = input.replace(/\b(?:qu[eé] eventos (?:tienen|hay con)|eventos con|hay|busco|quiero|tienen)\s+(?=mesas?\b)/i, "").replace(/\bmesas?\s*(?:vip)?\b/i, "eventos").trim();
    const fresh = explicitSearch.test(message) && !context.filters.awaitingLocation && /\ben\s+/i.test(message);
    const prior = fresh ? {} : context.filters;
    filters = { ...interpretCatalogMessage(input, prior, now) };
    if (!fresh) {
      filters.tableOnly = prior.tableOnly;
      filters.ticketName = prior.ticketName;
      filters.keyword = prior.keyword;
    }
    if (asksTable) {
      filters.tableOnly = true;
      filters.ticketName = asksVip ? "VIP" : undefined;
      if (!filters.place && !filters.title && !filters.coordinates) filters.awaitingLocation = true;
    }
    const named = input.match(/^(?:busco|buscar|quiero ver)\s+(?:el evento\s+)?(.+)$/i)?.[1];
    if (named && !asksTable && !filters.place && !filters.date && filters.maxPriceCents === undefined &&
        !/^(?:eventos|planes|conciertos?|m[uú]sica|fiestas?|festivales?|teatro|deportes?)$/i.test(named) &&
        !/electr[oó]nic[ao]/i.test(named)) filters = { title: named };
    if (/electr[oó]nic[ao]/i.test(message)) filters.keyword = "electrónic";
    if (filters.awaitingLocation && context.filters.awaitingLocation && !explicitSearch.test(message) && !asksTable && !/\b(?:hoy|mañana|menos de|hasta|fin de semana)\b/i.test(message)) {
      filters = { ...context.filters, place: message.trim().replace(/^en\s+/i, ""), awaitingLocation: false };
    }
    if (classification) {
      const category = classification === "general" ? "eventos" : classification;
      const normalized = message.replace(vagueBudget, "").replace(/\bfinde\b/giu, "fin de semana").replace(/\s+(?:y|con|para)\s*$/iu, "").trim();
      const local = interpretCatalogMessage(category + " " + normalized, {}, now);
      // Explicit price/date filters are parsed locally. The model cannot supply any monetary value.
      filters = { ...prior, ...local, title: undefined, place: local.awaitingLocation && /\bcerca de m[ií]\b/iu.test(message) ? undefined : local.place ?? prior.place };
      if (local.place || (local.awaitingLocation && /\bcerca de m[ií]\b/iu.test(message))) filters.coordinates = undefined;
      if (!filters.place && !filters.coordinates) filters.awaitingLocation = true;
      else filters.awaitingLocation = false;
      if (vagueBudget.test(message) && filters.maxPriceCents === undefined) context.awaitingBudget = true;
    }
    if (!filters.place && !filters.title && !filters.coordinates) filters.awaitingLocation = true;
    if (filters.maxPriceCents !== undefined || (fresh && !classification)) context.awaitingBudget = false;
    context.filters = filters;
    context.eventSlug = eventSlug;
  }
  if (filters.awaitingLocation) return answer("¿En qué ciudad o barrio quieres buscar?", ["Guayaquil", "Quito", "Cuenca"]);

  if (context.awaitingBudget) return answer("¿Cuál es tu presupuesto máximo por entrada?", ["$10", "$20", "$50"]);

  const results = await findCatalogEvents({ ...filters, ...(contextualQuestion && (purchaseGuide || !explicitSearch.test(message)) ? { eventSlug: context.eventSlug } : {}) }, now, { maxPages: 10, signal, db });
  if (!results) return answer("El precio final no está disponible en este momento. Puedes revisar los eventos y su cotización en el sitio.", [], [explore]);
  if (!results.length) return answer("No encontré eventos próximos con disponibilidad para esos filtros. Prueba otra ciudad, fecha o presupuesto.", ["Nueva búsqueda", "Eventos en Guayaquil"], [explore]);

  if (results.length === 1) context.eventSlug = results[0].slug;
  const selected = results[0];
  if (!purchaseGuide && contextualQuestion && paymentQuestion.test(message) && results.length === 1) {
    const paid = selected.options.find(option => option.cents !== undefined && option.cents > 0);
    if (!paid) return answer("Las opciones encontradas son gratuitas o su precio aún no está disponible. Revisa las condiciones en el detalle.", [], [{ kind: "event", slug: selected.slug, label: "Ver evento" }], [], results);
    try {
      const quote = await quotePayment([{ eventId: selected.id, eventTicketTypeId: paid.id, quantity: 1 }], db);
      return answer(quote.smartPayAvailable
        ? "Este evento permite PayPhone y transferencia bancaria SmartPay. Revisa la cotización y el método disponible al continuar."
        : "Este evento permite PayPhone. SmartPay no está disponible en la cotización actual.",
      [], [{ kind: "event", slug: selected.slug, label: "Ver evento" }], [], results);
    } catch {
      return answer("No pude comprobar los métodos ahora. Revisa las opciones vigentes en el detalle y checkout.", [], [{ kind: "event", slug: selected.slug, label: "Ver evento" }], [], results);
    }
  }

  const cards = results.map(event => ({
    slug: event.slug, title: event.title, mediaUrl: event.mediaUrl, mediaType: event.mediaType,
    eventDate: event.eventDate.toISOString(), city: event.city, venue: event.venue, location: event.location,
    priceCents: event.cents ?? null, hasPaidOption: event.hasPaidOption,
    options: [...event.options].sort((a, b) => (a.cents ?? Infinity) - (b.cents ?? Infinity)).slice(0, 4).map(option => ({
      name: option.name, quantity: option.quantity, priceCents: option.cents ?? null,
      capacity: option.capacity, location: option.location, isTable: option.isTable,
    })),
  }));
  if (purchaseGuide) {
    const introduction = results.length === 1 ? "Encontré el evento. Sigue estos pasos:" : "Encontré varias coincidencias. Elige el evento correcto y sigue estos pasos:";
    const freeAttendance = results.length === 1 && selected.cents === 0 && !selected.options.length;
    const steps = freeAttendance
      ? [
          "1. Pulsa Ver evento.",
          "2. Inicia sesión o crea tu cuenta si se solicita.",
          "3. Pulsa Confirmar asistencia.",
          "4. Consulta Mis entradas cuando se confirme tu asistencia.",
        ]
      : [
          "1. Pulsa Ver evento.",
          "2. Selecciona Comprar entrada e inicia sesión si se solicita.",
          "3. Elige la localidad y cantidad disponibles y completa los datos solicitados.",
          "4. Revisa el total y el método disponible; confirma el pago si corresponde.",
          "5. Cuando la compra esté confirmada, consulta Mis entradas.",
        ];
    return {
      ...answer([introduction, ...steps].join("\n"), ["Nueva búsqueda"], [], cards, results),
      purchaseGuide: true,
    };
  }
  return answer(results.length === 1 ? "Encontré esta opción disponible." : "Encontré estas opciones disponibles.", ["Nueva búsqueda", "Eventos este fin de semana"], [], cards, results);
}

export async function answerAssistant(message: string, contextId: string | undefined, eventSlug: string | undefined, signal: AbortSignal): Promise<Reply> {
  const old = contextId ? contexts.get(contextId) : undefined;
  const previous = old && old.expires > Date.now() ? old : undefined;
  const classification = previous?.awaitingEvent || previous?.awaitingBudget ? undefined : await preparePublicAssistantSearch(message, signal);
  const result = await resolvePublicAssistant(message, previous, eventSlug, signal, new Date(), undefined, classification);
  return { ...result.reply, contextId: remember(contextId, result.context) };
}
