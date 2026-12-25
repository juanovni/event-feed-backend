type SendEventRegistrationTemplateInput = {
  to: unknown;
  attendeeName: string;
  eventTitle: string;
  eventDate: string;
  location: string;
};

const WHATSAPP_API_VERSION = process.env.WHATSAPP_API_VERSION || "v22.0";
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const WHATSAPP_TEMPLATE_NAME =
  process.env.WHATSAPP_TEMPLATE_NAME || "event_details_reminder_1";
const WHATSAPP_TEMPLATE_LANGUAGE =
  process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en_US";

const getWhatsAppUrl = () => {
  return `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;
};

const extractPhoneValue = (phone: unknown): string => {
  if (typeof phone === "string") {
    return phone;
  }

  if (phone && typeof phone === "object" && "phone" in phone) {
    const nestedPhone = (phone as { phone?: unknown }).phone;
    return typeof nestedPhone === "string" ? nestedPhone : "";
  }

  return "";
};

const normalizePhone = (phone: unknown) => {
  return extractPhoneValue(phone).replace(/[^\d]/g, "");
};

export const isWhatsAppConfigured = () => {
  return Boolean(WHATSAPP_PHONE_NUMBER_ID && WHATSAPP_TOKEN);
};

export const sendEventRegistrationTemplate = async (
  input: SendEventRegistrationTemplateInput
) => {
  if (!isWhatsAppConfigured()) {
    return { sent: false, reason: "WhatsApp no configurado" };
  }

  const to = normalizePhone(input.to);

  if (!to) {
    return { sent: false, reason: "Telefono invalido" };
  }

  const payload = {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: WHATSAPP_TEMPLATE_NAME,
      language: {
        code: WHATSAPP_TEMPLATE_LANGUAGE,
      },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: input.attendeeName },
            { type: "text", text: input.eventTitle },
            { type: "text", text: input.eventDate },
            { type: "text", text: input.location },
          ],
        },
      ],
    },
  };

  const response = await fetch(getWhatsAppUrl(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new WhatsAppSendRejected(response.status);
  }

  const data = await response.json();
  requireMessageId(data);
  return { sent: true, data };
};

export class WhatsAppSendRejected extends Error {
  constructor(readonly status: number, readonly providerCode?: number, readonly providerSubcode?: number, readonly providerDetails?: string) {
    super(`WhatsApp rechazó la respuesta: ${status}`);
  }
}

export function sendWhatsAppInteractive(to: string, interactive: object) {
  return sendWhatsAppMessage(to, { type: "interactive", interactive });
}

export function sendWhatsAppText(to: string, body: string) {
  return sendWhatsAppMessage(to, { type: "text", text: { body } });
}

export function sendWhatsAppPurchaseTemplate(to: string, name: string, language: string, ticketsUrl: string) {
  return sendWhatsAppMessage(to, {
    type: "template",
    template: {
      name, language: { code: language },
      components: [{ type: "body", parameters: [{ type: "text", text: ticketsUrl }] }],
    },
  });
}

export const WHATSAPP_EXPLORE_EVENTS = "explore_events";

export const WHATSAPP_PURCHASE_HELP = "purchase_help";

export function sendWhatsAppImageTemplate(
  to: string,
  name: string,
  language: string,
  content: { imageUrl: string; parameters: string[]; urlSuffix?: string; quickReply: string },
) {
  return sendWhatsAppMessage(to, {
    type: "template",
    template: {
      name, language: { code: language },
      components: [
        { type: "header", parameters: [{ type: "image", image: { link: content.imageUrl } }] },
        { type: "body", parameters: content.parameters.map(text => ({ type: "text", text })) },
        ...(content.urlSuffix ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: content.urlSuffix }] }] : []),
        { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: content.quickReply }] },
      ],
    },
  });
}

async function uploadWhatsAppCarouselImage(imageUrl: string) {
  const url = new URL(imageUrl);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  const trustedOrigin = appUrl && URL.canParse(appUrl) ? new URL(appUrl).origin : undefined;
  if (url.protocol !== "https:" || url.username || url.password
    || (url.origin !== "https://res.cloudinary.com" && url.origin !== trustedOrigin)) return;

  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
    const mime = response.headers.get("content-type")?.split(";")[0];
    if (!response.ok || !response.body || (mime !== "image/jpeg" && mime !== "image/png")) {
      await response.body?.cancel();
      return;
    }

    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const reader = response.body.getReader();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 5 * 1024 * 1024) {
        await reader.cancel();
        return;
      }
      chunks.push(Uint8Array.from(value));
    }

    const form = new FormData();
    form.set("messaging_product", "whatsapp");
    form.set("file", new Blob(chunks, { type: mime }), mime === "image/png" ? "event.png" : "event.jpg");
    const endpoint = new URL("media", getWhatsAppUrl());
    const upload = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` },
      body: form,
      signal: AbortSignal.timeout(10000),
    });
    if (!upload.ok) return;
    const result = await upload.json() as { id?: unknown };
    if (typeof result.id === "string" && result.id) return result.id;
  } catch {
    // No message was sent, so the caller can safely fall back to text.
  }
}

export async function sendWhatsAppCarouselTemplate(
  to: string,
  name: string,
  language: string,
  place: string,
  cards: { imageUrl: string; parameters: string[]; urlSuffix: string }[],
) {
  if (!isWhatsAppConfigured()) throw new Error("WhatsApp no configurado.");
  const mediaIds = await Promise.all(cards.map(card => uploadWhatsAppCarouselImage(card.imageUrl)));
  if (mediaIds.some(id => !id)) return false;

  await sendWhatsAppMessage(to, {
    type: "template",
    template: {
      name, language: { code: language },
      components: [
        { type: "body", parameters: [{ type: "text", text: place }] },
        {
          type: "carousel",
          cards: cards.map((card, index) => ({
            card_index: index,
            components: [
              { type: "header", parameters: [{ type: "image", image: { id: mediaIds[index] } }] },
              { type: "body", parameters: card.parameters.map(text => ({ type: "text", text })) },
              { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: card.urlSuffix }] },
            ],
          })),
        },
      ],
    },
  });
  return true;
}

async function sendWhatsAppMessage(to: string, payload: object) {
  if (!isWhatsAppConfigured()) throw new Error("WhatsApp no configurado.");
  const response = await fetch(getWhatsAppUrl(), {
    method: "POST",
    headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, ...payload }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code?: number; error_subcode?: number; error_data?: { details?: unknown } } } | null;
    throw new WhatsAppSendRejected(
      response.status,
      typeof body?.error?.code === "number" ? body.error.code : undefined,
      typeof body?.error?.error_subcode === "number" ? body.error.error_subcode : undefined,
      typeof body?.error?.error_data?.details === "string"
        ? body.error.error_data.details.replace(/https?:\/\/\S+/gi, "[URL]").replace(/\b[\w-]{24,}\b/g, "[valor]").slice(0, 300)
        : undefined,
    );
  }
  const data = await response.json() as { messages?: { id?: string }[] };
  return requireMessageId(data);
}

function requireMessageId(data: { messages?: { id?: unknown }[] } | null) {
  const id = data?.messages?.[0]?.id;
  if (typeof id !== "string" || !id.trim()) throw new Error("WhatsApp no confirmó el envío.");
  return id;

}
