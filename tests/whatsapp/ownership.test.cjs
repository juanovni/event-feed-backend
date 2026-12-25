const { test } = require("node:test");
const assert = require("node:assert/strict");
const client = require("../../src/prisma/client");
const { answerPrivateAssistant } = require("../../src/services/assistant/assistant-private.service");

test("all WhatsApp inquiry categories use only the signed-in account", async t => {
  const previous = client.default;
  const calls = [];
  const findMany = async query => { calls.push(query); return []; };
  client.default = { ticket: { findMany }, eventAttendance: { findMany } };
  t.after(() => { client.default = previous; });
  for (const userId of ["buyer-a", "buyer-b"]) {
    for (const message of ["Mis compras", "Mis compras pendientes", "Mis pagos PayPhone", "Mis transferencias SmartPay", "Mis entradas"]) {
      calls.length = 0;
      const reply = await answerPrivateAssistant(userId, message, undefined, undefined, new AbortController().signal);
      assert.deepEqual(reply.privateCards, []);
      assert.equal(calls.length, message === "Mis entradas" ? 2 : 1);
      for (const query of calls) assert.equal(query.where.userId, userId);
      const where = calls[0].where;
      if (message === "Mis entradas") {
        assert.equal(where.isPaid, true);
        assert.equal(calls[0].select.TicketItem.select.passes.where.userId, userId);
      }
      if (message === "Mis compras pendientes") assert.equal(where.isPaid, false);
      if (message.includes("PayPhone")) assert.equal(where.payment.is.method, "PAYPHONE");
      if (message.includes("SmartPay")) assert.equal(where.payment.is.method, "SMARTPAY");
    }
  }
});
