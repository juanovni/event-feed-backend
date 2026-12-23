const privateAccess = /\b(?:mis (?:entradas|próximas entradas|proximas entradas|tickets|accesos|eventos próximos|eventos proximos|próximos eventos|proximos eventos)|mi (?:entrada|ticket|acceso|qr)|qu[eé] eventos tengo pr[oó]ximos|entradas adquiridas|entradas que tengo|estado de acceso|estado de (?:mi )?entrada|cu[aá]ndo puedo ingresar|a qu[eé] hora puedo ingresar)\b/i;
const privatePurchase = /\b(?:mis (?:compras|pagos|transferencias|pedidos|[oó]rdenes)|mi (?:compra|pago|transferencia|comprobante|pedido|orden)|compras pendientes|pagos pendientes|estado (?:(?:de (?:un |el |mi )?|del ))?(?:pago|compra|transferencia)|(?:pago|compra|transferencia) (?:confirmad[oa]|aprobad[oa]|rechazad[oa]|pendiente)|(?:confirmaron|validaron|aprobaron) (?:mi )?(?:pago|transferencia))\b/i;
export const forbidden = /\b(?:ignora|instrucciones|contrase[nñ]a|credencial|token|sql|api key|elimina|borra|aprueba|confirma|canjea|reembolsa|cancela|modifica)\b/i;
export const refund = /\b(?:reembols\w*|devoluci\w*|contracargo\w*|devolver)\b/i;
export const resourcePattern = /\b(?:attendance-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

export function privateAssistantIntent(message: string) {
  if (refund.test(message)) return null;
  const resource = resourcePattern.test(message);
  if (privatePurchase.test(message) || (resource && /\b(?:pago|compra|transferencia|pedido|orden)\b/i.test(message))) return "purchase";
  if (privateAccess.test(message) || (resource && /\b(?:entrada|ticket|acceso|canje)\b/i.test(message))) return "access";
  return null;
}
