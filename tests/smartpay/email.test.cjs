const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseBancoGuayaquilEmail } = require("../../src/services/smartpay/banco-guayaquil-email");

const bankFrom = "From: bancavirtual@bancoguayaquil.com";
const expectedFields = {
  reference: "0000001234",
  amountCents: 100,
  currency: "USD",
  beneficiaryMasked: "002XXX1234",
  occurredAt: new Date("2026-12-08T20:08:11Z"),
};

function sample(recipient = "beneficiario@example.test", masked = "002XXX1234") {
  const html = `<h1>Comprobante No. 0000001234</h1>
    <p>Datos del Ordenante 001XXX9876</p>
    <p>Datos del Beneficiario ${masked}</p>
    <p>Valor Transferido: <span id="txtValorTransferidoUSD">$ 1.00</span></p>
    <p>08/12/2026 15:08:11 Transacción exitosa</p>`;
  return [
    bankFrom,
    `To: ${recipient}`,
    "Subject: TRANSFERENCIAS INTERNAS",
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(html).toString("base64"),
  ].join("\r\n");
}

test("extrae el mismo comprobante en las copias de ordenante y beneficiario", () => {
  const beneficiary = parseBancoGuayaquilEmail(sample());
  const payer = parseBancoGuayaquilEmail(sample("ordenante@example.test"));
  assert.deepEqual(beneficiary.movement, expectedFields);
  assert.deepEqual(payer, beneficiary);
});

test("un aviso incompleto queda sin movimiento y puede identificarse al repetirlo", () => {
  const raw = sample("beneficiario@example.test", "sin cuenta");
  const first = parseBancoGuayaquilEmail(raw);
  const retry = parseBancoGuayaquilEmail("Received: by otro-servidor\r\n" + raw);
  assert.equal(first.movement, undefined);
  assert.deepEqual(first, retry);
});

test("evalúa solo el primer resultado del MX y exige DMARC alineado", async () => {
  const { classifyBankOrigin } = await import("../../cloudflare/smartpay/worker.mjs");
  const aligned = "Authentication-Results: mx.cloudflare.net; dkim=pass;\r\n dmarc=pass header.from=bancoguayaquil.com";
  const forged = "Authentication-Results: otro.example; dmarc=pass header.from=bancoguayaquil.com";
  const noAlignment = "Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=gmail.com";
  const failed = "Authentication-Results: mx.cloudflare.net; dmarc=fail header.from=bancoguayaquil.com";
  const hidden = "Authentication-Results: mx.cloudflare.net; spf=pass (ignored; dmarc=pass header.from=bancoguayaquil.com;)";
  const withHeader = value => value + "\r\n" + sample();
  assert.equal(classifyBankOrigin(withHeader(aligned)), "BANCO_GUAYAQUIL");
  for (const header of [forged, noAlignment, failed, hidden, forged + "\r\n" + aligned]) {
    assert.equal(classifyBankOrigin(withHeader(header)), "UNVERIFIED");
  }
  assert.equal(classifyBankOrigin(sample()), "UNVERIFIED");
  assert.equal(classifyBankOrigin(withHeader(aligned).replace(bankFrom, "From: otro@example.test")), "UNVERIFIED");
});
