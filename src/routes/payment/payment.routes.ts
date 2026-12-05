import { Router } from "express";
import { authenticate } from "../../middlewares/auth";
import { confirmPayment, preparePayment, quotePayment } from "../../services/payment/payment.service";

import {
  createWhatsAppCheckoutVerification,
  WhatsAppCheckoutVerificationRequired,
} from "../../services/whatsapp/whatsapp-checkout-verification.service";

import { PaymentPreparationConflict } from "../../services/payment/payment-preparation.service";

const router = Router();

router.post("/whatsapp-verification", authenticate, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const verification = await createWhatsAppCheckoutVerification(
    String(req.user!.id), req.body?.eventId, req.body?.whatsappCheckoutToken,
  );
  return verification
    ? res.status(201).json(verification)
    : res.status(404).json({ message: "La verificación de WhatsApp no está disponible para este enlace." });
});

router.post("/quote", authenticate, async (req, res) => {
  try {
    return res.json(await quotePayment(req.body.items));
  } catch (error) {
    console.error("Error calculando resumen:", error);
    return res.status(400).json({ message: "No se pudo calcular el resumen." });
  }
});

router.post("/prepare", authenticate, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    return res.status(201).json(await preparePayment(String(req.user!.id), req.body.items, req.body.expectedTotal, req.body.billingData, req.body.termsAccepted, req.body.promoterCode, req.body.whatsappCheckoutToken, req.body.whatsappVerificationCode, req.get("Idempotency-Key"), req.body.eventSocialShareCode));
  } catch (error) {
    if (error instanceof WhatsAppCheckoutVerificationRequired) {
      return res.status(409).json({ code: "WHATSAPP_VERIFICATION_REQUIRED", message: "Envía el mensaje de verificación en WhatsApp y vuelve a intentarlo." });
    }
    if (error instanceof PaymentPreparationConflict) {
      const status = error.code === "INVALID_CHECKOUT_KEY" ? 400 : 409;
      return res.status(status).json({ code: error.code, message: error.message });
    }
    console.error("Error al preparar el pago.");
    return res.status(400).json({ message: "No se pudo preparar el pago." });
  }
});

router.post("/confirm", authenticate, async (req, res) => {
  try {
    return res.json(await confirmPayment(String(req.user!.id), req.body.id, req.body.clientTransactionId, req.body.cancelProof));
  } catch (error) {
    console.error("Error confirmando pago:", error);
    return res.status(400).json({ message: "No se pudo confirmar el pago." });
  }
});

export default router;
