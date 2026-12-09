const MAX_EMAIL_BYTES = 256 * 1024;

export function classifyBankOrigin(raw) {
  const boundary = /\r?\n\r?\n/.exec(raw);
  if (!boundary) return "UNVERIFIED";

  const headers = raw.slice(0, boundary.index).replace(/\r?\n[ \t]+/g, " ");
  const from = [...headers.matchAll(/^From:[ \t]*([^\r\n]*)/gim)];
  if (from.length !== 1 || !/^bancavirtual@bancoguayaquil\.com$/i.test(from[0][1].trim())) {
    return "UNVERIFIED";
  }

  // Cloudflare antepone su resultado cuando recibe el mensaje como MX.
  const first = /^Authentication-Results:[ \t]*([^\r\n]*)/im.exec(headers)?.[1];
  if (!first) return "UNVERIFIED";
  // Las cláusulas dentro de comentarios o cadenas no son resultados de DMARC.
  const stripped = first.replace(/\((?:\\.|[^()\\])*\)|"(?:\\.|[^"\\])*"/g, " ");
  if (/[()"]/g.test(stripped)) return "UNVERIFIED";
  const [receiver, ...methods] = stripped.split(";");
  if (receiver.trim().toLowerCase() !== "mx.cloudflare.net") return "UNVERIFIED";

  // Admite el resultado DMARC simple y deja sintaxis ambigua para revisión.
  const dmarc = methods.map(method => method.trim()).filter(method => /^dmarc\s*=/i.test(method));
  const aligned = dmarc.length === 1 &&
    /^dmarc=pass(?:[ \t]+[\w.-]+=[\w.-]+)*[ \t]+header\.from=bancoguayaquil\.com(?:[ \t]+[\w.-]+=[\w.-]+)*$/i.test(dmarc[0]) &&
    [...dmarc[0].matchAll(/\bheader\.from=/gi)].length === 1;
  return aligned ? "BANCO_GUAYAQUIL" : "UNVERIFIED";
}

export default {
  async email(message, env) {
    if (message.rawSize > MAX_EMAIL_BYTES) {
      message.setReject("Message too large");
      return;
    }

    const endpoint = new URL("/api/smartpay/email", env.SMARTPAY_BACKEND_URL);
    if (endpoint.protocol !== "https:" || !env.SMARTPAY_EMAIL_SECRET) {
      throw new Error("SmartPay email delivery configuration is incomplete");
    }

    const body = await new Response(message.raw).arrayBuffer();
    const origin = classifyBankOrigin(new TextDecoder().decode(body));
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: `Bearer ${env.SMARTPAY_EMAIL_SECRET}`,
        "Content-Type": "message/rfc822",
        "X-SmartPay-Recipient": message.to,
        "X-SmartPay-Email-Origin": origin,
      },
      body,
    });
    if (!response.ok) {
      throw new Error(`SmartPay email delivery failed (${response.status})`);
    }

    console.log("SmartPay registró la entrega");
    if (env.SMARTPAY_PILOT_INBOX) {
      await message.forward(env.SMARTPAY_PILOT_INBOX);
    }
  },
};
