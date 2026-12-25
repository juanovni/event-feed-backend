const { test } = require("node:test");
const assert = require("node:assert/strict");
process.env.ASSISTANT_AI_WHATSAPP_ENABLED = "false";
const client = require("../../src/prisma/client");
const catalog = require("../../src/services/event/event-catalog.service");
const payment = require("../../src/services/payment/payment.service");
const { buildWhatsAppCatalogReply } = require("../../src/services/whatsapp/whatsapp-catalog.service");
const { eventInquiry } = require("../../src/services/whatsapp/whatsapp-event-question");
const { resolvePublicAssistant } = require("../../src/services/assistant/assistant.service");

const show = {
  id: "a", slug: "qa", title: "QA Evento Transferencia", eventDate: new Date("2035-01-01T01:00:00Z"),
  location: "Estadio", city: "Guayaquil", cents: 100, hasPaidOption: true,
  mediaType: "image", mediaUrl: "https://example.org/cover.jpg",
  options: [{ id: "v", name: "VIP Vibras", quantity: 1, cents: 112 },
    { id: "g", name: "General", quantity: 4, cents: 100 }],
};

function setup(t) {
  const previous = client.default;
  let filters;
  const db = {
    $executeRaw: async () => 0,
    whatsAppCatalogContext: {
      findUnique: async () => ({ filters }),
      upsert: async ({ update }) => { filters = update.filters; },
    },
    whatsAppCheckoutLink: { createMany: async () => ({ count: 1 }) },
  };
  client.default = { ...db, $transaction: async fn => fn(db) };
  t.after(() => { client.default = previous; });
  const find = t.mock.method(catalog, "findCatalogEvents", async () => [show]);
  const quote = t.mock.method(payment, "quotePayment", async () => ({ smartPayAvailable: true }));
  const ask = input => buildWhatsAppCatalogReply(input, new URL("https://thenextticket.com"), "id", "593000000");
  return { find, quote, ask };
}

test("named transfer question uses live quote, then refreshes and handles failures", async t => {
  const { find, quote, ask } = setup(t);
  const answer = await ask("¿Puedo pagar por transferencia para el evento QA Evento Transferencia?");
  assert.deepEqual(find.mock.calls[0].arguments[0], { title: show.title });
  assert.match(answer, /Sí, puedes pagar por transferencia/);
  assert.match(answer, /\/p\/qa\?wa=[\w-]{43}/);
  assert.equal(quote.mock.calls[0].arguments[0][0].eventId, "a");
  quote.mock.mockImplementation(async () => ({ smartPayAvailable: false }));
  assert.match(await ask("Métodos de pago"), /no está disponible/);
  assert.deepEqual(find.mock.calls[1].arguments[0], { eventSlug: "qa" });
  quote.mock.mockImplementation(async () => { throw Error("offline"); });
  assert.match(await ask("¿Aceptan tarjetas?"), /No pude comprobar/);
});

test("payment menu remembers the topic, resolves ambiguity by slug and replaces stale context", async t => {
  const { find, quote, ask } = setup(t);
  assert.match(await ask("Métodos de pago"), /Cómo se llama/);
  find.mock.mockImplementationOnce(async () => [show, { ...show, slug: "other" }]);
  assert.match(await ask(show.title), /Evento 2/);
  assert.equal(quote.mock.callCount(), 0);
  assert.match(await ask("Evento 2"), /PayPhone/);
  assert.deepEqual(find.mock.calls[1].arguments[0], { eventSlug: "other" });
  find.mock.mockImplementationOnce(async () => []);
  assert.match(await ask("¿Cuánto cuesta la entrada para Otro Show?"), /No encontré/);
  assert.deepEqual(find.mock.calls[2].arguments[0], { title: "Otro Show" });
});

test("inventory shows actual prices, time, VIP quantities and new stock, even for image templates", async t => {
  const { ask, find } = setup(t);
  const result = await ask("¿Quedan 3 entradas para el evento QA Evento Transferencia?");
  assert.match(result, /Hay disponibilidad para 3/);
  assert.match(result, /General.*1[.,]00.*4 disponibles/);
  assert.match(result, /VIP Vibras.*1[.,]12.*1 disponible/);
  assert.match(result, /IVA incluido/);
  assert.match(result, /Guayaquil/);
  assert.match(result, /2034/);
  const vip = await ask("¿Hay 2 entradas VIP?");
  assert.match(vip, /No encontré esa cantidad/);
  assert.doesNotMatch(vip, /General/);
  find.mock.mockImplementationOnce(async () => [{ ...show, options: [show.options[1]] }]);
  assert.match(await ask("Precio VIP"), /No encontré localidades VIP/);
});

test("free, unknown and private requests never trigger a payment quote", async t => {
  const { find, quote, ask } = setup(t);
  find.mock.mockImplementationOnce(async () => [{ ...show, cents: 0, options: [] }]);
  assert.match(await ask("Métodos de pago para el evento Gratis"), /gratuito/);
  find.mock.mockImplementationOnce(async () => [{ ...show, cents: undefined, options: [] }]);
  assert.match(await ask("Transferencia"), /No pude verificar/);
  assert.match(await ask("¿Cuál es el estado de mi transferencia?"), /\/tickets/);
  assert.equal(find.mock.callCount(), 2);
  assert.equal(quote.mock.callCount(), 0);
});

test("web FAQ, broad searches and budget filters retain their existing routes", async t => {
  const { find } = setup(t);
  for (const input of ["Eventos en Quito", "Hay conciertos hoy", "Entradas hasta $5", "Mesas VIP", "Hay eventos este fin de semana"]) {
    assert.equal(eventInquiry(input), undefined);
  }
  const web = await resolvePublicAssistant("Métodos de pago", undefined, undefined, new AbortController().signal);
  assert.match(web.reply.text, /checkout/);
  assert.equal(find.mock.callCount(), 0);
});

test("tier filtering and quantities keep matching options visible on long lists", async t => {
  const { find, ask } = setup(t);
  const general = await ask("Precio General para QA Evento Transferencia");
  assert.match(general, /General.*4 disponibles/);
  assert.doesNotMatch(general, /VIP/);
  const many = Array.from({length: 5}, (_, i) => ({ name: "Zona " + i, cents: 100, quantity: 1 }));
  find.mock.mockImplementationOnce(async () => [{ ...show, options: [...many, { name: "Palco", cents: 800, quantity: 6 }] }]);
  const answer = await ask("¿Quedan 5 entradas?");
  assert.match(answer, /Palco.*6 disponibles/);
  assert.match(answer, /Más localidades/);
});

test("named location and date questions override the previous event", async t => {
  const { find, ask } = setup(t);
  assert.match(await ask("¿Dónde queda el evento QA Evento Transferencia?"), /Estadio/);
  find.mock.mockImplementationOnce(async () => [{ ...show, location: "Estadio, Guayaquil" }]);
  const next = await ask("¿Cuándo es Festival Azul?");
  assert.doesNotMatch(next, /Guayaquil, Guayaquil/);
  assert.deepEqual(find.mock.calls[1].arguments[0], { title: "Festival Azul" });
  await ask("¿A qué hora empieza?");
  assert.deepEqual(find.mock.calls[2].arguments[0], { eventSlug: "qa" });
});
