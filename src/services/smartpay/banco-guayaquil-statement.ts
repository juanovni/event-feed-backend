const headers = [
  "#", "Fecha", "Fecha Contable", "Movimiento", "Documento", "Concepto", "Agencia",
  "Monto", "Saldo Efectivo", "Saldo", "Beneficiario", "Referencia 2", "Referencia 3",
].join("\t");

export class InvalidBankStatement extends Error {}

export function guayaquilBankDate(date: Date) {
  // Banco Guayaquil reports mainland Ecuador dates (UTC−05:00).
  return new Date(date.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);
}

export function parseBancoGuayaquilStatement(content: string) {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  const header = lines.findIndex(line => line.trim() === headers);
  const account = lines.slice(0, header).map(line => /^\s*CUENTA:\s*(\d{8,24})(?:\s|$)/.exec(line)?.[1]).find(Boolean);
  if (header < 0 || !account) throw new InvalidBankStatement("El archivo no tiene el formato del corte de Banco Guayaquil.");

  const credits = new Map<string, { document: string; orderCode: string; bankDate: string; amountCents: number }>();
  for (const line of lines.slice(header + 1)) {
    const fields = line.split("\t");
    if (!/^\d+$/.test(fields[0])) continue;
    const orderCode = fields[12]?.trim().toUpperCase();
    if (!/^TNT[A-F0-9]{24}$/.test(orderCode ?? "") || !/^NOTA (DE )?CREDITO$/.test(fields[3])) continue;
    const document = fields[4].trim();
    const [day, month, year] = fields[1].split("/");
    const bankDate = `${year}-${month}-${day}`;
    const date = new Date(bankDate + "T00:00:00Z");
    const amount = /^\$(\d+|\d{1,3}(?:,\d{3})+)\.(\d{2})$/.exec(fields[7].trim());
    const amountCents = amount ? Number(amount[1].replace(/,/g, "")) * 100 + Number(amount[2]) : 0;
    if (fields.length !== 13 || !/^\d{1,32}$/.test(document) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== bankDate || amountCents < 1 || amountCents > 2147483647) {
      throw new InvalidBankStatement("Un abono con código de pedido contiene datos inválidos.");
    }
    const credit = { document, orderCode, bankDate, amountCents };
    const existing = credits.get(document);
    if (existing && (existing.bankDate !== bankDate || existing.amountCents !== amountCents || existing.orderCode !== orderCode)) {
      throw new InvalidBankStatement("El mismo documento tiene datos contradictorios en el archivo.");
    }
    credits.set(document, credit);
  }
  return { account, credits: [...credits.values()] };
}
