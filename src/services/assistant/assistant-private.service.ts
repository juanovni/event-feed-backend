import { answerAssistant } from "./assistant.service";
import { assistantFaqVersion } from "./assistant-faq";
import { getAssistantPurchases } from "../payment/payment-recovery.service";
import { getAssistantAccesses } from "../admission/admission.service";

import { forbidden, privateAssistantIntent, resourcePattern } from "./assistant-intent";

const privateSuggestions = ["Mis compras pendientes", "Mis pagos PayPhone", "Mis transferencias SmartPay", "Mis entradas"];

export async function answerPrivateAssistant(
  userId: string, message: string, contextId: string | undefined, eventSlug: string | undefined, signal: AbortSignal,
) {
  const intent = privateAssistantIntent(message);
  if (!intent || forbidden.test(message)) return answerAssistant(message, contextId, eventSlug, signal);

  const resourceId = message.match(resourcePattern)?.[0].toLowerCase();
  const eventFilter = !resourceId && /\bmi (?:pago|compra|transferencia|entrada|acceso|ticket)\b/i.test(message) ? eventSlug : undefined;
  // Explicit resources are always checked against owner. A public event context may narrow a list,
  // but cannot override ownership or substitute another buyer.
  const result = intent === "purchase"
    ? await getAssistantPurchases(userId, {
      resourceId, eventSlug: eventFilter, method: /\bpayphone\b/i.test(message) ? "PAYPHONE" : /\bsmartpay\b|\btransferencias?\b/i.test(message) ? "SMARTPAY" : undefined,
      pending: !resourceId && /\bpendientes?\b/i.test(message),
    })
    : await getAssistantAccesses(userId, {
      resourceId, eventSlug: eventFilter, upcoming: !resourceId && /\bpr[oó]xim[oa]s?\b/i.test(message),
    });
  signal.throwIfAborted();
  const text = !result.items.length
    ? "No encontré compras o accesos propios que coincidan con esa consulta."
    : intent === "purchase" ? "Estas son tus compras registradas y su estado actual." : "Estas son tus entradas y accesos registrados.";
  return {
    contextId: null, faqVersion: assistantFaqVersion, text: text + (result.more ? " Puedes ver el resto en Mis entradas." : ""),
    suggestions: privateSuggestions, cards: [], privateCards: result.items,
    actions: [{ kind: "tickets" as const, label: "Mis entradas" }],
  };
}
