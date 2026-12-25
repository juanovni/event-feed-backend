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
  t.after(async () => {
    server.close();
    await db.whatsAppInboundMessage.deleteMany({ where: { id: inboundId } });
    await db.supportCase.deleteMany({ where: { chatKey: whatsappChatKey(sender) } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  await db.user.createMany({ data: ids.map((id, i) => ({
    id, username: id, email: id + "@example.org", password: "unused", role: i >= 2 ? "admin" : "user",
  })) });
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
  const created = await request(owner, "POST", "/cases", { category: "payment", body: "Me cobraron dos veces" });
  assert.equal(created.status, 201);
  assert.equal(created.data.priority, "URGENT");
  const code = created.data.code;
  assert.equal((await request(other, "GET", "/cases/" + code)).status, 404);
  assert.equal((await request(other, "POST", "/cases/" + code + "/messages", { version: 1, body: "hola" })).status, 404);
  const claims = await Promise.all([first, second].map(agent => modify(agent, code, 1, "claim")));
  assert.deepEqual(claims.map(r => r.status).sort(), [204, 409]);
  const [agent, outsider] = claims[0].status === 204 ? [first, second] : [second, first];
  assert.equal((await modify(outsider, code, 2, "resolve")).status, 409);
  assert.equal((await modify(agent, code, 2, "priority", { priority: "HIGH" })).status, 204);
  assert.equal((await modify(agent, code, 3, "reply", { body: "Estamos revisando tu caso." })).status, 204);
  const detail = (await request(owner, "GET", "/cases/" + code)).data;
  assert.equal(detail.status, "WAITING");
  assert.equal((await modify(agent, code, detail.version, "claim")).status, 204);
  assert.equal((await request(owner, "GET", "/cases/" + code)).data.status, "WAITING");
  assert.equal(detail.entries.length, 4);
  assert.equal(detail.agent, undefined);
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
