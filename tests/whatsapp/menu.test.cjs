const { test } = require("node:test");
const assert = require("node:assert/strict");
process.env.WHATSAPP_TOKEN = "mock";
process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
process.env.ENABLE_WHATSAPP_AUTO_CONFIRMATION = "false";
process.env.ASSISTANT_PUBLIC_ENABLED = "true";
process.env.ASSISTANT_AI_WHATSAPP_ENABLED = "false";
delete process.env.WHATSAPP_SUPPORT_EMAIL;
const prisma = require("../../src/prisma/client").default;
const { sendMenu, menuAction, interactiveReply } = require("../../src/services/whatsapp/whatsapp-menu");
const { processWhatsAppInbox } = require("../../src/services/whatsapp/whatsapp-inbox.service");
const app = new URL("https://example.org");

test("interactive IDs are allowlisted and text commands preserve budget and free searches", () => {
  assert.equal(menuAction("¡Hola!"), "welcome");
  assert.equal(menuAction("opcion 2"), "search");
  assert.equal(menuAction("5"), undefined);
  assert.equal(menuAction("Cómo compro una entrada para Festival"), undefined);
  assert.equal(interactiveReply.safeParse({ type: "list_reply", list_reply: { id: "tnt:approve" } }).success, false);
});

test("only a definitive format rejection falls back to text", async t => {
  const requests = [];
  const fetch = t.mock.method(global, "fetch", async (_, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json({ messages: [{ id: "mock" }] }, { status: requests.length === 1 ? 400 : 200 });
  });
  await sendMenu("593000000");
  assert.match(requests[1].text.body, /Opción 2 · Buscar eventos/);
  fetch.mock.mockImplementation(async () => { throw Error("timeout"); });
  await assert.rejects(sendMenu("593000000"), /timeout/);
  assert.equal(fetch.mock.callCount(), 3);
});

test("inbox routes list, buttons, location, purchase links and legacy help without live services", async t => {
  const sent = [];
  t.mock.method(global, "fetch", async (_, init) => {
    sent.push(JSON.parse(init.body));
    return Response.json({ messages: [{ id: "mock" }] });
  });
  let payload;
  const statuses = [];
  const db = {
    whatsAppInboundMessage: {
      findMany: async () => [{ id: "msg", payload, receivedAt: new Date() }],
      findFirst: async () => null, count: async () => 1,
      updateMany: async ({data}) => { statuses.push(data.status); return { count: 1 }; },
    },
    whatsAppChatConsent: { findUnique: async () => null },
    supportCase: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    whatsAppCatalogContext: { findUnique: async () => null, upsert: async () => {} },
    whatsAppCheckoutLink: { createMany: async () => ({ count: 1 }) },
    $executeRaw: async () => 0,
  };
  // Prisma delegates are getters. Replace the client for this test only.
  const client = require("../../src/prisma/client");
  client.default = { ...db, $transaction: callback => callback(db) };
  t.after(() => { client.default = prisma; });
  const run = async message => {
    payload = { from: "593990000001", timestamp: String(Math.floor(Date.now()/1000)), ...message };
    await processWhatsAppInbox(app);
    assert.equal(statuses.at(-1), "processed");
    return sent.at(-1).interactive;
  };
  const token = "a".repeat(32);
  for (const count of [0, 1]) {
    client.default.whatsAppCheckoutVerification = { updateMany: async () => ({ count }) };
    await run({ type: "text", text: { body: "Confirmar compra " + token } });
    assert.match(sent.at(-1).text.body, count ? /no confirma el pago/ : /otro código/);
    assert.ok(!sent.at(-1).text.body.includes(token));
  }
  const menu = await run({ type: "text", text: { body: "Hola" } });
  const rows = menu.action.sections[0].rows;
  assert.equal(rows.length, 10);
  for (const row of rows) {
    const answer = await run({ type: "interactive", interactive: { type: "list_reply", list_reply: row } });
    assert.equal(answer.type, "button");
    assert.ok(answer.action.buttons.every(b => b.reply.title.length <= 20));
    if (row.id === "tnt:cases") assert.match(answer.body.text, /No encontré casos de este chat/);
    if (row.id === "tnt:support") assert.match(answer.body.text, /Asesor:/);
    if (row.id === "tnt:payment") assert.match(answer.body.text, /evita pagar de nuevo/);
  }
  for (const [body, path] of [
    ["Mis compras", "compras"], ["¿Cuál es el estado de mi pago?", "compras"],
    ["Mis transferencias SmartPay", "smartpay"], ["Mis pagos PayPhone", "payphone"],
    ["Mis compras pendientes", "pendientes"], ["Mis entradas", "entradas"],
    ["Mi compra 12345678-1234-1234-1234-123456789012", "compras"],
    ["Me cobraron dos veces", "compras"],
  ]) {
    const response = await run({ type: "text", text: { body } });
    assert.equal(response.body.text.match(/https:\/\/\S+/)[0], app.origin + "/tickets/consulta/" + path);
    assert.doesNotMatch(JSON.stringify(response), /593990000001|12345678|wa=|token=/);
  }
  const help = await run({ type: "button", button: { payload: "purchase_help" } });
  assert.match(help.body.text, /example.org\/tickets/);
  const again = await run({ type: "interactive", interactive: { type: "button_reply", button_reply: help.action.buttons[1].reply } });
  assert.equal(again.type, "list");
  const catalog = require("../../src/services/event/event-catalog.service");
  t.mock.method(catalog, "findCatalogEvents", async () => [{
    id: "event", title: "Fiesta", slug: "fiesta", location: "Quito", eventDate: new Date(), cents: 100,
    options: [{ name: "VIP", cents: 100, quantity: 1 }],
  }]);
  await run({ type: "location", location: { latitude: -2, longitude: -79 } });
  const guide = await run({ type: "text", text: { body: "Cómo compro una entrada para Fiesta" } });
  assert.match(guide.body.text, /VIP.*1 disponible/);
  assert.match(guide.body.text, /\/p\/fiesta\?wa=[\w-]{43}/);
  assert.match(guide.body.text, /Cómo comprar/);
  db.whatsAppCatalogContext.findUnique = async () => { throw Error("offline"); };
  const fallback = await run({ type: "text", text: { body: "Busco Fiesta" } });
  assert.match(fallback.body.text, /example.org\/explorar/);
});
