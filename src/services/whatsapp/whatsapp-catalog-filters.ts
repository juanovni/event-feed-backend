import { z } from "zod";

export const coordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const catalogFiltersSchema = z.object({
  title: z.string().optional(),
  place: z.string().optional(),
  category: z.array(z.string()).optional(),
  date: z.object({ from: z.string(), until: z.string() }).optional(),
  maxPriceCents: z.number().int().min(-1).optional(),
  coordinates: coordinatesSchema.optional(),
  awaitingLocation: z.boolean().optional(),
});
export type CatalogFilters = z.infer<typeof catalogFiltersSchema>;
export type CatalogLocation = z.infer<typeof coordinatesSchema>;

const dayMs = 86_400_000;
const utcOffset = 5 * 60 * 60 * 1000;
const weekdayNames = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const categories = [
  { match: /\b(?:conciertos?|música|musica)\b/iu, terms: ["concierto", "música", "musica"] },
  { match: /\b(?:fiestas?|festivales?)\b/iu, terms: ["fiesta", "festival"] },
  { match: /\bdeportes?\b/iu, terms: ["deport"] },
  { match: /\bteatro\b/iu, terms: ["teatro"] },
];

function dateRange(text: string, now: Date) {
  const localToday = Math.floor((now.getTime() - utcOffset) / dayMs) * dayMs + utcOffset;
  const weekday = new Date(localToday - utcOffset).getUTCDay();
  const explicit = text.match(/\b\d{4}-\d{2}-\d{2}\b/u)?.[0];
  const weekend = text.match(/\b(?:este |el )?fin de semana\b/iu)?.[0];
  const relative = text.match(/\b(hoy|mañana)\b/iu)?.[0];
  const day = text.match(/\b(?:este |el )?(domingo|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado)\b/iu);
  let start: number;
  let days = 1;
  let phrase: string;
  if (explicit) {
    const date = new Date(`${explicit}T00:00:00-05:00`);
    if (!Number.isFinite(date.getTime()) || new Date(date.getTime() - utcOffset).toISOString().slice(0, 10) !== explicit) return;
    start = date.getTime();
    phrase = explicit;
  } else if (weekend) {
    start = localToday + ((6 - weekday + 7) % 7) * dayMs;
    if (weekday === 0) days = 1;
    else days = 2;
    if (weekday === 0) start = localToday;
    phrase = weekend;
  } else if (relative) {
    start = localToday + (relative.toLowerCase() === "hoy" ? 0 : dayMs);
    phrase = relative;
  } else if (day) {
    const plain = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
    const target = weekdayNames.findIndex(name => plain(name) === plain(day[1]));
    start = localToday + ((target - weekday + 7) % 7) * dayMs;
    phrase = day[0];
  } else {
    return;
  }
  return { phrase, from: new Date(start).toISOString(), until: new Date(start + days * dayMs).toISOString() };
}

export function interpretCatalogMessage(message: string | CatalogLocation, previous: CatalogFilters, now: Date): CatalogFilters {
  if (typeof message !== "string") {
    const { place: _place, title: _title, awaitingLocation: _request, ...other } = previous;
    return { ...other, coordinates: message };
  }
  const text = message.trim().replace(/[¿?¡!]+/g, "").slice(0, 180);
  if (/^(?:nueva b[uú]squeda|empezar de nuevo|reiniciar)$/iu.test(text)) return {};

  const matchCategory = categories.find(entry => entry.match.test(text));
  const date = dateRange(text, now);
  const budget = text.match(/\b(?:por\s+)?(?:menos de|hasta|m[aá]ximo(?: de)?|presupuesto(?: de)?)\s*\$?\s*(\d{1,6}(?:[.,]\d{1,2})?)(?:\s*(?:usd|d[oó]lares?))?/iu);
  const nearby = /\b(?:cerca de m[ií]|cercanos|mi ubicaci[oó]n)(?=\s|$|[,.;])/iu.test(text);
  const changes: CatalogFilters = {};
  if (matchCategory) changes.category = matchCategory.terms;
  if (date) changes.date = { from: date.from, until: date.until };
  if (budget) {
    const exclusive = /\bmenos de/iu.test(budget[0]);
    changes.maxPriceCents = Math.round(Number(budget[1].replace(",", ".")) * 100) - Number(exclusive);
  }
  const withoutConstraints = [date?.phrase, budget?.[0]].reduce<string>(
    (value, phrase) => phrase ? value.replace(phrase, " ") : value, text,
  ).replace(/\s+/g, " ").trim().replace(/\s+(?:por|para)$/iu, "");
  const place = withoutConstraints.match(/(?:^|\s)(?:cerca de|por la zona de)\s+(.+)$/iu)?.[1]
    ?? withoutConstraints.match(/^en\s+(.+)$/iu)?.[1]
    ?? (matchCategory || /^(?:qu[eé]\s+)?(?:eventos|planes)\b/iu.test(text)
      ? withoutConstraints.match(/\sen\s+(.+)$/iu)?.[1] : undefined)
    ?? (previous.awaitingLocation && !matchCategory && !date && !budget && !nearby ? withoutConstraints : undefined);

  if (nearby) {
    const { place: _place, title: _title, coordinates: _coordinates, ...other } = previous;
    return { ...other, ...changes, awaitingLocation: true };
  }
  if (place) {
    // A general catalog query starts fresh. Short follow-ups refine the current search.
    if (/^(?:qu[eé]\s+)?(?:eventos|planes)(?:\s+hay)?\s+en\s+/iu.test(withoutConstraints)) {
      return { ...changes, place };
    }
    const { place: _place, title: _title, coordinates: _coordinates, awaitingLocation: _request, ...other } = previous;
    return { ...other, ...changes, place };
  }
  if (matchCategory || date || budget) {
    const awaitingLocation = previous.awaitingLocation || (!previous.place && !previous.coordinates && !previous.title);
    return { ...previous, ...changes, awaitingLocation };
  }
  if (!text || /^(?:hola|buenas(?: tardes| noches)?|buenos d[ií]as|eventos|planes|qu[eé] (?:eventos|planes) hay)$/iu.test(text)) return {};
  return { title: withoutConstraints.replace(/^(?:busco|buscar|quiero ver)\s+(?:el evento\s+)?/iu, "").trim() };
}
