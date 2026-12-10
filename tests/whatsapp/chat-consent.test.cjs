const assert = require("node:assert/strict");
const { test } = require("node:test");
const prisma = require("../../src/prisma/client").default;
const {
  canSendWhatsAppPurchaseNotice,
  recordWhatsAppChatActivity,
  resolveWhatsAppPurchaseConsent,
  whatsappChatKey,
  whatsappServiceWindowMs,
} = require("../../src/services/whatsapp/whatsapp-chat-consent.service");

const recipient = "593990000001";
const consentAt = new Date(Date.now() - 5000);

test("a purchase gets a notification only from a consenting chat on its valid event link", async () => {
  let allowed = false;
  const tx = {
    whatsAppCheckoutLink: {
      findUnique: async ({ where }) => where.eventId === "event-1"
        ? { inboundMessage: { payload: { from: recipient } } } : null,
    },
    whatsAppChatConsent: {
      findUnique: async ({ where }) => {
        assert.equal(where.contactHash, whatsappChatKey(recipient));
        return { allowed, decisionAt: consentAt };
      },
    },
  };

  const token = "A".repeat(43);
  assert.equal(await resolveWhatsAppPurchaseConsent(tx, "event-1", token), null);
  allowed = true;
  assert.equal(await resolveWhatsAppPurchaseConsent(tx, "other-event", token), null);
  assert.deepEqual(await resolveWhatsAppPurchaseConsent(tx, "event-1", token), {
    recipient, verifiedAt: consentAt, usesChatConsent: true,
  });
});

test("dispatch stops at the 24-hour boundary and respects changes to consent", async t => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const chat = { allowed: true, decisionAt: consentAt, lastInboundAt: new Date(now - whatsappServiceWindowMs + 1) };
  const delegate = prisma.whatsAppChatConsent;
  const findUnique = delegate.findUnique;
  delegate.findUnique = async () => chat;
  t.after(() => { delegate.findUnique = findUnique; });

  assert.equal(await canSendWhatsAppPurchaseNotice(recipient, consentAt), true);
  chat.lastInboundAt = new Date(now - whatsappServiceWindowMs);
  assert.equal(await canSendWhatsAppPurchaseNotice(recipient, consentAt), false);
  chat.lastInboundAt = new Date(now);
  chat.allowed = false;
  assert.equal(await canSendWhatsAppPurchaseNotice(recipient, consentAt), false);
  chat.allowed = true;
  chat.decisionAt = new Date(now);
  assert.equal(await canSendWhatsAppPurchaseNotice(recipient, consentAt), false);
});

test("the consent command comes from inbound chat and acceptance requires a recorded prompt", async () => {
  const updates = [];
  const tx = {
    $executeRaw: async () => 1,
    whatsAppChatConsent: { updateMany: async input => updates.push(input) },
  };
  const timestamp = String(Math.floor(Date.now() / 1000));
  const base = { from: recipient, timestamp, type: "text" };
  await recordWhatsAppChatActivity(tx, { ...base, text: { body: "Hola" } });
  await recordWhatsAppChatActivity(tx, { ...base, text: { body: "ACEPTO AVISOS" } });
  await recordWhatsAppChatActivity(tx, { ...base, text: { body: "CANCELAR AVISOS" } });
  assert.equal(updates.length, 2);
  assert.equal(updates[0].data.allowed, true);
  assert.equal(updates[0].where.promptedAt.lte.getTime(), Number(timestamp) * 1000);
  assert.equal(updates[1].data.allowed, false);
  assert.equal(updates[1].where.OR[1].decisionAt.lte.getTime(), Number(timestamp) * 1000);
});
