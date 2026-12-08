const MAX_EMAIL_BYTES = 256 * 1024;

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
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: `Bearer ${env.SMARTPAY_EMAIL_SECRET}`,
        "Content-Type": "message/rfc822",
        "X-SmartPay-Recipient": message.to,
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
