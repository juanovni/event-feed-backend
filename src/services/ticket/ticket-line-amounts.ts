export function calculateTicketLineAmounts(base: number, quantity: number, taxRate: number) {
  const unitSubtotal = Math.round(base * 100);
  const unitTax = Math.round(unitSubtotal * taxRate);
  return {
    subtotal: unitSubtotal * quantity,
    tax: unitTax * quantity,
  };
}
