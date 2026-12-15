import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import prisma from "../../prisma/client";
import { authenticate } from "../../middlewares/auth";
import { decideSmartPayFeePayment, issueSmartPayFeeCuts, listSmartPayFeeCuts, reportSmartPayFeePayment, SmartPayFeeError } from "../../services/settlement/smartpay-fee-collection.service";

const router = Router();
export default router;
router.use(authenticate);

const upload = multer({ limits: { fileSize: 1024 * 1024, files: 1, fields: 4, parts: 5, fieldSize: 256 } }).single("proof");

function proofType(bytes?: Buffer) {
  if (!bytes) return;
  if (bytes.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "image/jpeg";
}

async function isAdmin(id: string) {
  return (await prisma.user.findUnique({ where: { id }, select: { role: true } }))?.role === "admin";
}

router.get("/events/:eventId", async (req, res, next) => {
  try {
    const actorId = String(req.user!.id);
    const eventId = String(req.params.eventId);
    if (!await isAdmin(actorId)) {
      const owns = await prisma.event.findFirst({ where: { id: eventId, userId: actorId }, select: { id: true } });
      if (!owns) return res.sendStatus(403);
      return res.json(await listSmartPayFeeCuts({ eventId, organizerId: actorId }));
    }
    return res.json(await listSmartPayFeeCuts({ eventId }));
  } catch (error) { next(error); }
});

router.post("/events/:eventId/issue", async (req, res, next) => {
  try {
    if (!await isAdmin(String(req.user!.id))) return res.sendStatus(403);
    return res.json(await issueSmartPayFeeCuts(String(req.params.eventId)));
  } catch (error) {
    if (error instanceof SmartPayFeeError) return res.status(409).json({ message: error.message });
    next(error);
  }
});

router.post("/cuts/:cutId/payments", (req, res, next) => {
  upload(req, res, error => {
    if (error instanceof multer.MulterError) return res.status(400).json({ message: "Adjunta un comprobante de hasta 1 MB." });
    if (error) return next(error);
    next();
  });
}, async (req, res, next) => {
  const input = z.object({
    id: z.string().uuid(),
    amountCents: z.string().regex(/^\d{1,10}$/).transform(Number).pipe(z.number().int().min(1).max(2147483647)),
    bankReference: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,80}$/),
  }).safeParse(req.body);
  const type = proofType(req.file?.buffer);
  if (!input.success || !type || !req.file) return res.status(400).json({ message: "Indica importe, referencia y un comprobante PDF, PNG o JPEG." });
  try {
    return res.json(await reportSmartPayFeePayment({ cutId: String(req.params.cutId), organizerId: String(req.user!.id) },
      { ...input.data, proof: new Uint8Array(req.file.buffer), proofType: type }));
  } catch (error) {
    if (error instanceof SmartPayFeeError) return res.status(409).json({ message: error.message });
    next(error);
  }
});

router.get("/cuts/:cutId/payments/:paymentId/proof", async (req, res, next) => {
  try {
    const actorId = String(req.user!.id);
    const admin = await isAdmin(actorId);
    const payment = await prisma.smartPayFeePayment.findFirst({
      where: { id: String(req.params.paymentId), cutId: String(req.params.cutId), ...(admin ? {} : { cut: { organizerId: actorId } }) },
      select: { proof: true, proofType: true },
    });
    if (!payment) return res.sendStatus(404);
    const extension = payment.proofType === "application/pdf" ? "pdf" : payment.proofType === "image/png" ? "png" : "jpg";
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    return res.attachment(`comprobante-smartpay.${extension}`).type(payment.proofType).send(Buffer.from(payment.proof));
  } catch (error) { next(error); }
});

router.patch("/cuts/:cutId/payments/:paymentId", async (req, res, next) => {
  const input = z.discriminatedUnion("status", [
    z.object({ status: z.literal("VERIFIED"), receivedAt: z.string().datetime({ offset: true }).transform(value => new Date(value)) }),
    z.object({ status: z.literal("REJECTED"), reason: z.string().trim().min(1).max(500) }),
  ]).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Revisa la decisión y la fecha o el motivo." });
  try {
    const actorId = String(req.user!.id);
    if (!await isAdmin(actorId)) return res.sendStatus(403);
    return res.json(await decideSmartPayFeePayment(String(req.params.cutId), String(req.params.paymentId), actorId, input.data));
  } catch (error) {
    if (error instanceof SmartPayFeeError) return res.status(409).json({ message: error.message });
    next(error);
  }
});

router.put("/cuts/:cutId/invoice", async (req, res, next) => {
  const input = z.object({ accessKey: z.string().regex(/^\d{49}$/) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Ingresa la clave de acceso de 49 dígitos." });
  try {
    if (!await isAdmin(String(req.user!.id))) return res.sendStatus(403);
    const result = await prisma.smartPayFeeCut.updateMany({
      where: { id: String(req.params.cutId), OR: [{ invoiceKey: null }, { invoiceKey: input.data.accessKey }] },
      data: { invoiceKey: input.data.accessKey },
    });
    return result.count ? res.json({ ok: true }) : res.status(409).json({ message: "El corte no existe o ya tiene otro comprobante." });
  } catch (error) { next(error); }
});
