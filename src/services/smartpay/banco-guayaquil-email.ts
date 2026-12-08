import { createHash } from "node:crypto";

export function parseBancoGuayaquilEmail(raw: string) {
  const separator = /\r?\n\r?\n/.exec(raw);
  const headers = separator ? raw.slice(0, separator.index).replace(/\r?\n[ \t]+/g, " ") : "";
  const body = separator ? raw.slice(separator.index + separator[0].length) : raw;
  const header = (name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, "im").exec(headers)?.[1]?.trim();
  const contentType = header("Content-Type");
  const encoding = header("Content-Transfer-Encoding")?.toLowerCase();

  // Excluye cabeceras de tránsito. La identidad de la operación se deduplica por separado.
  const deliveryKey = createHash("sha256").update(JSON.stringify([
    header("From"), header("Subject"), body.replace(/\s/g, ""),
  ])).digest("hex");

  if (header("Subject")?.toUpperCase() !== "TRANSFERENCIAS INTERNAS" ||
      !/^text\/html(?:\s*;|$)/i.test(contentType ?? "") || encoding !== "base64") {
    return { deliveryKey };
  }

  const encoded = body.replace(/\s/g, "");
  if (encoded.length % 4 || !/^[a-z0-9+/]+={0,2}$/i.test(encoded)) return { deliveryKey };

  const html = Buffer.from(encoded, "base64").toString("utf8");
  const text = html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ");
  const reference = /Comprobante\s+No\.?\s*(\d{1,32})\b/i.exec(text)?.[1];
  const amount = /id=["']txtValorTransferidoUSD["'][^>]*>\s*\$\s*([\d,]+)\.(\d{2})\s*</i.exec(html);
  const amountCents = amount ? Number(amount[1].replace(/,/g, "")) * 100 + Number(amount[2]) : 0;
  const beneficiary = /Datos del Beneficiario(.*?)Valor Transferido/i.exec(text)?.[1];
  const beneficiaryMasked = beneficiary?.match(/\b\d{3}X+\d{4}\b/i)?.[0]?.toUpperCase();
  const date = /\b(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}:\d{2}:\d{2})\b/.exec(text);
  if (!reference || !beneficiaryMasked || !date ||
      !Number.isInteger(amountCents) || amountCents <= 0 || amountCents > 2147483647) {
    return { deliveryKey };
  }

  const localDate = `${date[3]}-${date[2]}-${date[1]}T${date[4]}`;
  const calendar = new Date(`${localDate}Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 19) !== localDate) {
    return { deliveryKey };
  }

  return {
    deliveryKey,
    movement: {
      reference,
      amountCents,
      currency: "USD",
      beneficiaryMasked,
      occurredAt: new Date(`${localDate}-05:00`),
    },
  };
}

export function maskBancoGuayaquilAccount(account: string) {
  return `${account.slice(0, 3)}${"X".repeat(account.length - 7)}${account.slice(-4)}`;
}
