export function calculateTicketLineAmounts(base: number, quantity: number, taxRate: number) {
  const unitSubtotal = Math.round(base * 100);
  const unitTax = Math.round(unitSubtotal * taxRate);
  return {
    subtotal: unitSubtotal * quantity,
    tax: unitTax * quantity,
  };
}

export function ticketTaxRateFromConfig() {
  const rate = Number(process.env.TICKET_TAX_RATE);
  return process.env.TICKET_TAX_RATE && Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : undefined;
}

export function isTicketOnSale(ticket: { price: number; quantity: number; validUntil: Date | null }, now: Date, quantity = 1) {
  return Number.isFinite(ticket.price) && ticket.price >= 0
    && ticket.quantity >= quantity && (!ticket.validUntil || ticket.validUntil > now);
}

export function withCatalogTicketPrice<T extends { price: number; publicPriceCents: number | null }>(ticket: T) {
  const taxRate = ticketTaxRateFromConfig();
  const legacy = taxRate === undefined ? undefined : calculateTicketLineAmounts(ticket.price, 1, taxRate);
  return {
    ...ticket,
    salePriceCents: ticket.publicPriceCents ?? (legacy ? legacy.subtotal + legacy.tax : null),
  };
}
