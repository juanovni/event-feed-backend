export const assistantFaqVersion = "1";

export type AssistantAction = { kind: "explore" | "login" | "tickets" | "event"; slug?: string; label: string };

type Faq = { patterns: RegExp; text: string; action?: AssistantAction };

const faqs: Faq[] = [
  { patterns: /\b(?:reembols|devoluci|devolver|contracargo)/i, text: "Consulta las condiciones del evento y utiliza el contacto del organizador que figure en sus detalles. La solicitud requiere revisión; desde aquí puedes recibir orientación." },
  { patterns: /\b(?:qr|c[oó]digo de acceso|canje)\b/i, text: "Cuando tu compra o asistencia esté confirmada, abre Tickets y accesos desde tu cuenta. Allí podrás acceder a tu entrada y consultar las condiciones de ingreso.", action: { kind: "tickets", label: "Mis entradas" } },
  { patterns: /\b(?:edad|menores|restricciones|condiciones|requisitos)\b/i, text: "Las restricciones de edad y las condiciones dependen de cada evento. Revisa la descripción y consulta al organizador si algún requisito no está indicado." },
  { patterns: /\b(?:iva|impuesto|comisi[oó]n|cargo|cargos)\b/i, text: "Los precios públicos de las entradas incluyen IVA. El checkout muestra la cotización vigente y el total que debes revisar antes de confirmar." },
  { patterns: /\b(?:c[oó]mo|d[oó]nde)\b.*\b(?:comprar|compro|reservar|reservo|adquirir)\b/i, text: "Abre el detalle del evento, selecciona la localidad y cantidad disponibles y revisa el total antes de confirmar tu compra.", action: { kind: "explore", label: "Explorar eventos" } },
  { patterns: /\b(?:m[eé]todo[s]? de pago|payphone|smartpay|transferencia|transferir|pagar|tarjeta)\b/i, text: "El checkout indica los métodos de pago disponibles para el evento. PayPhone y SmartPay se muestran según la configuración y elegibilidad; revisa el total antes de continuar." },
  { patterns: /\b(?:mis entradas|mis tickets|mi entrada|mis compras|mi compra|mi pago|mi transferencia|mi comprobante|mi pedido|mis pedidos|mi orden|mis [oó]rdenes|mi qr)\b/i, text: "Para consultar una compra, un pago o una entrada propia, inicia sesión y abre Tickets y accesos. El estado oficial de tus compras está en esa pantalla.", action: { kind: "tickets", label: "Mis entradas" } },
];

export function findAssistantFaq(message: string) {
  return faqs.find(faq => faq.patterns.test(message));
}
