/** undefined allows local organizers; null disables new production SmartPay activity. */
export function smartPayPilotEmail(): string | null | undefined {
  const email = process.env.SMARTPAY_PILOT_ORGANIZER_EMAIL?.trim().toLowerCase();
  if (email) return email;
  return process.env.NODE_ENV === "production" ? null : undefined;
}

export function canOrganizeSmartPay(user: { role: string; email: string } | null) {
  const email = smartPayPilotEmail();
  return user?.role === "publisher" && email !== null &&
    (email === undefined || user.email.toLowerCase() === email);
}
