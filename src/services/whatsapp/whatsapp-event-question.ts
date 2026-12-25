import { z } from "zod";

export const pendingQuestion = z.object({
  topic: z.enum(["payment", "inventory", "details"]),
  quantity: z.number().int().positive().optional(),
  tier: z.enum(["VIP", "General"]).optional(),
  choices: z.array(z.string()).max(3).optional(),
});
type Question = z.infer<typeof pendingQuestion>;
type Inquiry = { question: Question; title?: string; slug?: string };

const methods = /^(?:qu[eé] )?(?:m[eé]todos|formas) de pago(?: hay| aceptan)?$/i;
const pay = /^(?:(?:puedo|se puede|c[oó]mo puedo|c[oó]mo se puede) )?pagar(?: (?:por|con) (?:transferencia(?: bancaria)?|tarjeta|smartpay|payphone))?$/i;
const provider = /^(?:aceptan |hay )?(?:transferencias?(?: bancarias?)?|tarjetas?|smartpay|payphone)$/i;
const inventory = /^(?:cu[aá]nto (?:cuestan?|valen?)|qu[eé] precio (?:tiene|tienen)|cu[aá]ntas? (?:entradas?|boletos?|localidades)|precios?|disponibilidad|cupos?|localidades|entradas?|boletos?|vip|general|(?:quedan|hay) (?:\d+ |entradas?|boletos?|cupos?|localidades|disponibilidad|vip))\b/i;
const details = /^(?:d[oó]nde (?:es|queda|se realiza)|cu[aá]ndo es|a qu[eé] hora (?:es|empieza)|horarios?|fecha|ubicaci[oó]n|informaci[oó]n|detalles)$/i;
const broadSearch = /\b(?:eventos|planes|mesas?|conciertos?|festivales?|fiestas?|hoy|mañana|gratis|este finde)\b/i;

// Separate the question from the title before checking keywords. An event
// named "QA Evento Transferencia" should not turn a price request into a payment request.
export function eventInquiry(message: string, pending?: Question): Inquiry | undefined {
  const text = message.replace(/^[¡¿]+|[?!.]+$/g, "").trim();
  if (!text || /\b(?:presupuesto|hasta|menos de|cerca de|este fin de semana)\b|\$/i.test(text)) return;
  const selection = text.match(/^evento ([123])$/i);
  const slug = selection && pending?.choices?.[Number(selection[1]) - 1];
  if (slug && pending) return { question: pending, slug };

  const named = text.match(/^(.+?)\s+(?:para(?: el)?|del|en el|el)\s+evento\s+(.+)$/i)
    ?? text.match(/^(.+?)\s+para(?: el)?\s+(.+)$/i)
    ?? text.match(/^((?:qu[eé] )?(?:m[eé]todos|formas) de pago(?: hay| aceptan)?) (?:del|de|en(?: el)?) (.+)$/i)
    ?? text.match(/^(d[oó]nde (?:es|queda)|cu[aá]ndo es|a qu[eé] hora (?:es|empieza)) (.+)$/i)
    ?? (!methods.test(text) && text.match(/^(.+?)\s+(?:del|de|en(?: el)?)\s+(.+)$/i));
  const head = named ? named[1] : text;
  const subject = named ? named[2].trim() : "";
  const title = subject && !/^(?:(?:ese|este|el) evento|(?:(?:las?|los?) )?(?:entradas?|boletos?))$/i.test(subject)
    ? subject : undefined;
  if (methods.test(head) || pay.test(head) || provider.test(head)) return { question: { topic: "payment" }, title };
  if (details.test(head)) return { question: { topic: "details" }, title };
  if (inventory.test(head) && !broadSearch.test(head) && !/\ben\s+(?!el evento\b)/i.test(text)
      && !/^(?:hoy|mañana|este |el fin de semana)/i.test(subject)) {
    const amount = head.match(/\b([1-9]\d?)\s+(?:entradas?|boletos?|cupos?|vip|general)\b/i);
    const tier = /\bvip\b/i.test(head) ? "VIP" : /\bgeneral(?:es)?\b/i.test(head) ? "General" : undefined;
    return { question: { topic: "inventory", quantity: amount ? Number(amount[1]) : undefined, tier }, title };
  }
  if (pending && !/^(?:eventos|planes|mesas?|conciertos?|fiestas?|festivales?) (?:en|hoy|mañana)\b/i.test(text) && !/^(?:busco|buscar|quiero)\b|\b(?:qr|canje|restricciones|edad|menores|comisi[oó]n|iva|condiciones|requisitos)\b/i.test(text)) {
    return { question: pending, title: text };
  }
}
