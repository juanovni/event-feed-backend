import { Router } from "express";
import { z } from "zod";
import { getSmartPayCheckout, reportSmartPayReference } from "../../services/smartpay/smartpay-checkout";
import { authenticate } from "../../middlewares/auth";
import { cancelSmartPayPayment, confirmPayment, preparePayment, quotePayment, reconcilePayphoneFailure } from "../../services/payment/payment.service";

import {
  createWhatsAppCheckoutVerification,
  WhatsAppCheckoutVerificationRequired,
} from "../../services/whatsapp/whatsapp-checkout-verification.service";

import { PaymentPreparationConflict } from "../../services/payment/payment-preparation.service";
import { getPendingPurchases, getPurchaseStatus } from "../../services/payment/payment-recovery.service";

const router = Router();

router.get("/pending", authenticate, async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try {
    return res.json(await getPendingPurchases(String(req.user!.id)));
  } catch (error) {
    return next(error);
  }
});

router.get("/attempts/:attemptId", authenticate, async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const id = z.string().uuid().safeParse(req.params.attemptId);
  if (!id.success) return res.sendStatus(404);
  try {
    const purchase = await getPurchaseStatus(String(req.user!.id), id.data);
    return purchase ? res.json(purchase) : res.sendStatus(404);
  } catch (error) {
    return next(error);
  }
});

router.post("/attempts/:attemptId/check", authenticate, async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const id = z.string().uuid().safeParse(req.params.attemptId);
  if (!id.success) return res.sendStatus(404);
  const userId = String(req.user!.id);
  try {
    const purchase = await getPurchaseStatus(userId, id.data);
    if (!purchase) return res.sendStatus(404);
    if (purchase.method !== "PAYPHONE" || !["pending", "awaiting_payment"].includes(purchase.status)) {
      return res.json(purchase);
    }
    try {
      await reconcilePayphoneFailure(userId, id.data);
    } catch {
      return res.status(502).json({ message: "No pudimos verificar el pago con PayPhone." });
    }
    return res.json(await getPurchaseStatus(userId, id.data));
  } catch (error) {
    return next(error);
  }
});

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
  const method = z.enum(["PAYPHONE", "SMARTPAY"]).default("PAYPHONE").safeParse(req.body?.method);
  if (!method.success) return res.sendStatus(400);
  try {
    return res.status(201).json(await preparePayment(String(req.user!.id), req.body.items, req.body.expectedTotal, req.body.billingData, req.body.termsAccepted, req.body.promoterCode, req.body.whatsappCheckoutToken, req.body.whatsappVerificationCode, req.get("Idempotency-Key"), req.body.eventSocialShareCode, method.data, req.body.quoteToken));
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

router.get("/smartpay/event/:eventId", authenticate, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.json(await getSmartPayCheckout(String(req.user!.id), { eventId: String(req.params.eventId) }));
});

router.get("/smartpay/:attemptId", authenticate, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const checkout = await getSmartPayCheckout(String(req.user!.id), { attemptId: String(req.params.attemptId) });
  return checkout ? res.json(checkout) : res.sendStatus(404);
});

router.post("/smartpay/:attemptId/cancel", authenticate, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.body?.notTransferred !== true) {
    return res.status(400).json({ message: "Confirma que aún no hiciste la transferencia." });
  }
  const result = await cancelSmartPayPayment(String(req.user!.id), String(req.params.attemptId));
  if (result.status === "missing") return res.sendStatus(404);
  if (result.status === "canceled") return res.sendStatus(204);
  return res.status(409).json({ message: "Esta transferencia ya está en revisión o fue pagada. Actualiza su estado." });
});

router.post("/smartpay/:attemptId/reference", authenticate, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const reference = z.string().trim().regex(/^\d{1,32}$/).safeParse(req.body?.reference);
  if (!reference.success) return res.status(400).json({ message: "Ingresa un número de comprobante válido." });
  const result = await reportSmartPayReference(String(req.user!.id), String(req.params.attemptId), reference.data);
  if (!result) return res.sendStatus(404);
  if (result === "conflict") return res.status(409).json({ message: "La compra ya tiene un comprobante registrado." });
  return res.json(result);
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
