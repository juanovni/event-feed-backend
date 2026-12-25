import { supportInstructions } from "./whatsapp-support";
import { privateAssistantIntent } from "../assistant/assistant-intent";
import { z } from "zod";
import { sendWhatsAppInteractive, sendWhatsAppText, WhatsAppSendRejected } from "../notification/whatsapp.service";

const titles = {
  buy: "Comprar entradas",
  search: "Buscar eventos",
  methods: "Métodos de pago",
  tickets: "Mis entradas y QR",
  payment: "Problemas de pago",
  refund: "Cambios y reembolsos",
  support: "Hablar con asesor",
  cases: "Mis casos",
  notices: "Mis avisos",
  purchases: "Mis compras y pagos",
  pending: "Pagos pendientes",
  smartpay: "Mis transferencias",
  payphone: "Mis pagos PayPhone",
  menu: "Menú principal",
};
type Action = keyof typeof titles;
const supportEmail = z.string().email().safeParse(process.env.WHATSAPP_SUPPORT_EMAIL);
const options: Action[] = ["buy", "search", "methods", "tickets", "payment", "refund"];
if (supportEmail.success) options.push("support");
options.push("purchases");
if (!supportEmail.success) options.push("support");
options.push("cases", "notices");

const privatePaths = {
  purchases: "compras", pending: "pendientes", smartpay: "smartpay",
  payphone: "payphone", tickets: "entradas",
} as const;
type PrivateTopic = keyof typeof privatePaths;

const selection = z.object({
  id: z.string().startsWith("tnt:").transform(id => id.slice(4))
    .pipe(z.enum(Object.keys(titles) as Action[])),
});
export const interactiveReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("list_reply"), list_reply: selection }),
  z.object({ type: z.literal("button_reply"), button_reply: selection }),
]);

export function menuAction(text: string): Action | "welcome" | undefined {
  const key = text.trim().toLowerCase().replace(/^[¡¿]+|[.!?]+$/g, "").trim();
  if (/^(hola|buenas(?: tardes| noches)?|buenos d[ií]as|ayuda)$/.test(key)) return "welcome";
  if (/^(men[uú](?: principal)?|inicio)$/.test(key)) return "menu";
  // Bare numbers are valid replies to the catalog's budget question.
  const option = key.match(/^opci[oó]n ([1-9]|10)$/);
  if (option) return options[Number(option[1]) - 1];
  if (/^(asesor|soporte|contactar a soporte|(?:quiero |necesito )?hablar con (?:un )?(?:asesor|agente|humano))$/.test(key)) return "support";
  if (/^(no (?:me llegaron|recibí|recibi|encuentro) (?:mis |las )?entradas|mi qr|mis entradas)$/.test(key)) return "tickets";
  if (/^(me cobraron (?:dos veces|y no (?:tengo|recibí|recibi) (?:mis )?entradas)|pago pendiente|pago rechazado|cobro doble)$/.test(key)) return "payment";
  const intent = privateAssistantIntent(key);
  if (intent === "access" || /^(?:ver )?(?:mi qr|mis entradas y qr|mis accesos)$/.test(key)) return "tickets";
  if (intent === "purchase" || /^(?:consultar |ver )?(?:estado de (?:pago|compra)|mis compras y pagos)$/.test(key)) {
    if (/\bpendientes?\b/.test(key)) return "pending";
    if (/\b(?:smartpay|transferencias?)\b/.test(key)) return "smartpay";
    if (/\bpayphone\b/.test(key)) return "payphone";
    return "purchases";
  }
  return options.find(action => titles[action].toLowerCase() === key);
}

async function deliver(to: string, interactive: object, fallback: string) {
  try {
    await sendWhatsAppInteractive(to, interactive);
  } catch (error) {
    // A timeout may mean Meta already delivered the message.
    if (!(error instanceof WhatsAppSendRejected) || error.status !== 400) throw error;
    await sendWhatsAppText(to, fallback);
  }
}

export function sendMenu(to: string) {
  const text = "👋 ¡Hola! Soy el asistente virtual de *TheNextTicket*.\n\nElige una opción o escribe tu consulta. Si buscas un evento, dime su nombre o ciudad.";
  const rows = options.map(key => ({ id: "tnt:" + key, title: titles[key] }));
  return deliver(to, {
    type: "list", body: { text },
    action: { button: "Ver opciones", sections: [{ title: "¿Qué necesitas?", rows }] },
  }, [text, ...rows.map((row, i) => "Opción " + (i + 1) + " · " + row.title)].join("\n"));
}

export function sendChoices(to: string, text: string, actions: Action[]) {
  const fallback = text + "\n\nEscribe *menú* para ver más opciones.";
  if (text.length > 1024) return sendWhatsAppText(to, fallback.length <= 4096 ? fallback : text);
  const buttons = actions.map(key => ({ type: "reply", reply: { id: "tnt:" + key, title: titles[key] } }));
  return deliver(to, { type: "button", body: { text }, action: { buttons } }, fallback);
}

export function sendHelp(to: string, topic: PrivateTopic | "payment" | "support" | "refund", appUrl: URL) {
  const link = (key: PrivateTopic) => new URL(process.env.ASSISTANT_PUBLIC_ENABLED === "true"
    ? "/tickets/consulta/" + privatePaths[key] : "/tickets", appUrl).href;
  if (topic !== "payment" && topic !== "support" && topic !== "refund") {
    const hint = topic === "tickets"
      ? "Abre una entrada confirmada para ver su QR. Si falta, revisa tu cuenta y el correo de confirmación, incluido spam. No compartas tu QR."
      : "Si ya ves un cargo, evita pagar de nuevo hasta comprobar el estado. No envíes claves ni datos de tarjeta.";
    const text = "*" + titles[topic] + "*\nInicia sesión con la cuenta que usaste para comprar. Solo verás los resultados en tu cuenta.\n" + link(topic) + "\n\n" + hint;
    return sendChoices(to, text, topic === "tickets" ? ["payment", "menu", "purchases"]
      : topic === "purchases" ? ["pending", "tickets", "menu"] : ["purchases", "tickets", "menu"]);
  }
  const contact = supportEmail.success
    ? "Escribe a " + supportEmail.data + " e indica el nombre del evento y qué ocurrió."
    : "Busca el contacto del organizador en la ficha del evento.";
  const messages = {
    payment: "*¿Te cobraron y no ves tu entrada?*\nSi hay un cargo o un pago pendiente, evita pagar de nuevo. Consulta el estado con la cuenta que usaste para comprar.\n" + link("purchases") + "\n\n¿Ves dos cargos o el problema continúa? " + contact + " No envíes claves ni datos de tarjeta.",
    support: "*Atención al cliente*\n" + supportInstructions + (supportEmail.success ? "\n\n" + contact : ""),
    refund: "*Cambios y reembolsos*\nRevisa las condiciones de tu evento y consulta al organizador desde la ficha. Las solicitudes requieren revisión. Este chat no procesa devoluciones.",
  };
  return sendChoices(to, messages[topic], topic === "payment" ? ["pending", "support", "menu"]
    : topic === "support" ? ["cases", "menu"] : ["tickets", "support", "menu"]);
}
