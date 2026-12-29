const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");
const express = require("express");

test("case ownership, assignment, priorities, replies and WhatsApp delivery", {
  skip: !process.env.SUPPORT_TEST_DATABASE_URL && "Requires an isolated PostgreSQL test database",
}, async t => {
  process.env.DATABASE_URL = process.env.SUPPORT_TEST_DATABASE_URL;
  process.env.JWT_ACCESS_SECRET = randomUUID();
  process.env.WHATSAPP_PHONE_NUMBER_ID = randomUUID();
  const db = require("../../src/prisma/client").default;
  const transport = require("../../src/services/notification/whatsapp.service");
  const { supportCommand } = require("../../src/services/whatsapp/whatsapp-support");
  const app = express();
  app.use(express.json(), require("../../src/routes/support/support.routes").default);
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const [owner, other, first, second] = ids;
  const { whatsappChatKey } = require("../../src/services/whatsapp/whatsapp-chat-consent.service");
  const sender = "593990000000";
  const inboundId = randomUUID();
  const categoryId = randomUUID();
  const eventId = randomUUID();
  const purchaseIds = [randomUUID(), randomUUID(), randomUUID()];
  t.after(async () => {
    server.close();
    await db.whatsAppInboundMessage.deleteMany({ where: { id: inboundId } });
    await db.supportCase.deleteMany({ where: { chatKey: whatsappChatKey(sender) } });
    await db.ticketItem.deleteMany({ where: { ticketId: { in: purchaseIds } } });
    await db.paymentAttempt.deleteMany({ where: { ticketId: { in: purchaseIds } } });
    await db.ticket.deleteMany({ where: { id: { in: purchaseIds } } });
    await db.event.deleteMany({ where: { id: eventId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  await db.user.createMany({ data: ids.map((id, i) => ({
    id, username: id, email: id + "@example.org", password: "unused", role: i >= 2 ? "admin" : "user",
  })) });
  await db.category.create({ data: { id: categoryId, name: categoryId } });
  await db.event.create({ data: {
    id: eventId, slug: eventId, title: "Festival", description: "Evento de prueba", mediaType: "image",
    mediaUrl: "https://example.org/image", cost: 25, currency: "USD", location: "Quito", eventDate: new Date(),
    attendees: 0, userId: first, categoryId,
  } });
  for (const [i, purchaseId] of purchaseIds.entries()) {
    await db.ticket.create({ data: {
      id: purchaseId, userId: i === 2 ? other : owner, subTotal: 50, tax: 0, total: 50,
      itemsInOrder: 2, isPaid: i === 0,
      TicketItem: { create: { eventId, quantity: 2, price: 25 } },
      payment: { create: { status: i === 0 ? "approved" : "pending" } },
    } });
  }
  async function request(actor, method, path, data) {
    const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
      method, headers: {
        "Content-Type": "application/json",
        ...(actor ? { Authorization: "Bearer " + jwt.sign({ id: actor }, process.env.JWT_ACCESS_SECRET, { expiresIn: "5m" }) } : {}),
      }, body: data && JSON.stringify(data),
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, data: await response.json().catch(() => null) };
  }
  const modify = (actor, code, version, action, extra) => request(actor, "PATCH", "/admin/cases/" + code,
    { version, change: { action, ...extra } });
  assert.equal((await request(null, "GET", "/cases")).status, 401);
  assert.equal((await request(owner, "GET", "/admin/cases")).status, 403);
  assert.equal((await request(owner, "POST", "/cases", { category: "other", body: "clave: 12345" })).status, 400);
  const unlinked = await request(owner, "POST", "/cases", { category: "other", body: "Tengo una consulta" });
  assert.equal(unlinked.status, 201);
  assert.equal(unlinked.data.purchaseId, null);
  assert.equal(unlinked.data.purchase, null);
  const purchases = await request(owner, "GET", "/purchases");
  assert.equal(purchases.status, 200);
  assert.deepEqual(purchases.data.items.map(item => item.id).sort(), purchaseIds.slice(0, 2).sort());
  assert.equal((await request(owner, "POST", "/cases", { category: "payment", body: "Me cobraron dos veces", purchaseId: purchaseIds[2] })).status, 404);
  assert.equal((await request(other, "POST", "/cases", { category: "payment", body: "Me cobraron dos veces", purchaseId: randomUUID() })).status, 404);
  const created = await request(owner, "POST", "/cases", { category: "payment", body: "Me cobraron dos veces", purchaseId: purchaseIds[1] });
  assert.equal(created.status, 201);
  assert.equal(created.data.priority, "URGENT");
  assert.equal(created.data.purchaseId, purchaseIds[1]);
  assert.equal(created.data.purchase.paymentStatus, "pending");
  assert.equal(created.data.purchase.event.title, "Festival");
  assert.equal(created.data.purchase.itemsInOrder, 2);
  assert.equal(created.data.purchase.total, 50);
  assert.equal(created.data.purchase.currency, "USD");
  assert.match(created.data.purchase.ticketNumber, /^TCK-/);
  const code = created.data.code;
  assert.equal((await request(other, "GET", "/cases/" + code)).status, 404);
  assert.equal((await request(other, "POST", "/cases/" + code + "/messages", { version: 1, body: "hola" })).status, 404);
  const claims = await Promise.all([first, second].map(agent => modify(agent, code, 1, "claim")));
  assert.deepEqual(claims.map(r => r.status).sort(), [204, 409]);
  const [agent, outsider] = claims[0].status === 204 ? [first, second] : [second, first];
  const adminDetail = (await request(agent, "GET", "/admin/cases/" + code)).data;
  assert.equal(adminDetail.customer.id, owner);
  assert.equal(adminDetail.customer.email, owner + "@example.org");
  assert.equal(adminDetail.customer.purchaseCount, 1);
  assert.equal(adminDetail.assignee.id, agent);
  assert.deepEqual(adminDetail.purchase, created.data.purchase);
  assert.equal((await modify(outsider, code, 2, "resolve")).status, 409);
  assert.equal((await modify(agent, code, 2, "priority", { priority: "HIGH" })).status, 204);
  assert.equal((await modify(agent, code, 3, "reply", { body: "Estamos revisando tu caso." })).status, 204);
  const detail = (await request(owner, "GET", "/cases/" + code)).data;
  assert.equal(detail.status, "WAITING");
  assert.equal((await modify(agent, code, detail.version, "claim")).status, 204);
  assert.equal((await request(owner, "GET", "/cases/" + code)).data.status, "WAITING");
  assert.equal(detail.entries.length, 4);
  assert.equal(detail.agent, undefined);
  assert.equal(detail.customer, undefined);
  assert.equal(detail.assignee, undefined);
  assert.deepEqual(detail.purchase, created.data.purchase);
  assert.equal((await modify(agent, code, 4, "resolve")).status, 204);
  assert.equal((await request(owner, "POST", "/cases/" + code + "/messages", { version: 5, body: "Necesito más ayuda" })).status, 204);
  assert.equal((await request(owner, "GET", "/cases/" + code)).data.status, "OPEN");

  const command = (body, at = new Date()) => supportCommand(sender, body, randomUUID(), at);
  assert.equal(await command("¿Cuánto cuesta la entrada?"), undefined);
  const opened = await command("Asesor: No recibí mis entradas", new Date(Date.now() - 86400001));
  const chat = opened.match(/TNT-[0-9A-F]{12}/)[0];
  assert.match(await supportCommand("593990000001", chat, randomUUID(), new Date()), /No encontré/);
  assert.equal((await request(owner, "GET", "/cases/" + chat)).status, 404);
  assert.equal((await modify(agent, chat, 1, "claim")).status, 204);
  const send = t.mock.method(transport, "sendWhatsAppText", async () => "wamid.mock");
  const reply = version => modify(agent, chat, version, "reply", { body: "Gracias por avisarnos." });
  assert.equal((await reply(2)).status, 409);
  assert.equal(send.mock.callCount(), 0);
  assert.ok((await command("Asesor: Mi QR aparece canjeado")).includes(chat));
  assert.equal((await reply(3)).status, 204);
  assert.equal(send.mock.calls[0].arguments[0], sender);
  assert.match(await command("Mis casos"), /Esperando tu respuesta/);
  const getChat = async () => (await request(agent, "GET", "/admin/cases/" + chat)).data;
  assert.equal((await getChat()).recipient, undefined);
  assert.equal((await getChat()).customer, null);
  assert.equal((await getChat()).purchase, null);
  assert.equal((await getChat()).priority, "URGENT");
  assert.equal((await reply(3)).status, 409);
  send.mock.mockImplementationOnce(async () => { throw new transport.WhatsAppSendRejected(400); });
  assert.equal((await reply(5)).status, 502);
  assert.equal((await getChat()).entries.at(-1).delivery, "rejected");
  send.mock.mockImplementationOnce(async () => { throw Error("timeout"); });
  assert.equal((await reply(6)).status, 502);
  assert.equal((await getChat()).entries.at(-1).delivery, "unknown");
  assert.equal(send.mock.callCount(), 3);
  assert.equal((await getChat()).status, "IN_PROGRESS");
  assert.equal((await modify(agent, chat, 7, "resolve")).status, 204);
  const active = await request(agent, "GET", "/admin/cases?status=active");
  assert.ok(!active.data.items.some(item => item.code === chat));
  assert.match(await command(chat), /Resuelto/);
  const { processWhatsAppInbox } = require("../../src/services/whatsapp/whatsapp-inbox.service");
  const interactive = t.mock.method(transport, "sendWhatsAppInteractive", async () => "wamid.mock");
  const payload = { id: inboundId, from: sender, type: "text", timestamp: String(Math.floor(Date.now() / 1000)),
    text: { body: "Asesor: Me cobraron dos veces para Festival" } };
  await db.whatsAppInboundMessage.create({ data: { id: inboundId, payload } });
  await processWhatsAppInbox(new URL("https://example.org"));
  await processWhatsAppInbox(new URL("https://example.org"));
  assert.equal(interactive.mock.callCount(), 1);
  const receipt = interactive.mock.calls[0].arguments[1].body.text;
  assert.match(receipt, /Prioridad Urgente/);
  assert.ok(!receipt.includes(chat));
  const redacted = await db.whatsAppInboundMessage.findUnique({ where: { id: inboundId } });
  assert.equal(redacted.status, "processed");
  assert.equal(redacted.payload.text, undefined);
  assert.equal(await db.supportEntry.count({ where: { inboundId } }), 1);
});
