const assert = require("node:assert/strict");
const test = require("node:test");
const { parseBancoGuayaquilStatement, guayaquilBankDate, InvalidBankStatement } =
  require("../../src/services/smartpay/banco-guayaquil-statement");

const code = "TNT0123456789ABCDEF01234567";
const header = "#\tFecha\tFecha Contable\tMovimiento\tDocumento\tConcepto\tAgencia\tMonto\tSaldo Efectivo\tSaldo\tBeneficiario\tReferencia 2\tReferencia 3";
const credit = (document, amount, reference, movement = "NOTA DE CREDITO") =>
  ["1", "09/12/2026", "10/12/2026", movement, document, "TRANSF.INTRABANCARIAS", "MATRIZ",
    amount, "$10.00", "$10.00", "", "BANCO GUAYAQUIL S.A", reference].join("\t");
const statement = (...rows) => ["\uFEFF", "\tCorte de Estado de Cuenta", "\tCUENTA:\t0012344711\t\tNOMBRE:\tQA",
  "", header, ...rows].join("\r\n");

test("uses Referencia 3 and preserves leading zeroes in Documento", () => {
  const row = credit("001234", "$1,234.56", code, "NOTA CREDITO");
  const result = parseBancoGuayaquilStatement(statement(row, row, credit("00999", "$1.00", "PRUEBA")));
  assert.deepEqual(result, { account: "0012344711", credits: [
    { document: "001234", orderCode: code, bankDate: "2026-12-09", amountCents: 123456 },
  ] });
});

test("skips debits and rejects conflicting entries for the same document", () => {
  assert.deepEqual(parseBancoGuayaquilStatement(statement(credit("01", "$1.00", code, "NOTA DE DEBITO"))).credits, []);
  assert.throws(() => parseBancoGuayaquilStatement(statement(credit("01", "$1.00", code), credit("01", "$2.00", code))),
    InvalidBankStatement);
});

test("compares days in Ecuador continental time", () => {
  assert.equal(guayaquilBankDate(new Date("2026-12-10T04:59:59Z")), "2026-12-09");
  assert.equal(guayaquilBankDate(new Date("2026-12-10T05:00:00Z")), "2026-12-10");
});
