import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import multer from "multer";
import { InvalidBankStatement } from "../../services/smartpay/banco-guayaquil-statement";
import { importSmartPayStatement, retrySmartPayStatementCredit } from "../../services/smartpay/smartpay-statement";
import express, { NextFunction, Request, Response, Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth";
import prisma from "../../prisma/client";
import { finalizeSmartPayReview, getSmartPayReview, listSmartPayReviews, recordSmartPayReview, reviewDecisionSchema } from "../../services/smartpay/smartpay-review";
import { canOrganizeSmartPay } from "../../services/smartpay/smartpay-pilot";
import { lockActiveSmartPayConnection } from "../../services/smartpay/smartpay-connection";
import { maskBancoGuayaquilAccount, parseBancoGuayaquilEmail } from "../../services/smartpay/banco-guayaquil-email";

const router = Router();
export const smartPayEmailRoutes = Router();
const aliasSchema = z.email().max(254).transform(value => value.toLowerCase());
const beneficiaryEmailSchema = z.string().trim().pipe(z.union([z.literal(""), z.email().max(254)])).transform(email => email || null).nullable();
const connectionSchema = z.object({
  bankAccount: z.string().regex(/^\d{8,24}$/),
  beneficiaryName: z.string().trim().min(1).max(120),
  beneficiaryEmail: beneficiaryEmailSchema.optional(),
  accountType: z.enum(["AHORROS", "CORRIENTE"]),
}).strict();
const activationSchema = z.object({
  reference: z.string().regex(/^\d{1,32}$/),
  confirmedCredit: z.literal(true),
}).strict();
const publicConnection = {
  id: true, bankAccount: true, beneficiaryName: true, beneficiaryEmail: true, accountType: true,
  emailAlias: true, status: true, verifiedAt: true,
  notices: {
    where: { movementId: { not: null } },
    orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { receivedAt: true },
  },
} satisfies Prisma.SmartPayConnectionSelect;

function presentConnection(connection: Prisma.SmartPayConnectionGetPayload<{ select: typeof publicConnection }>) {
  const { notices, ...details } = connection;
  return {
    ...details,
    bankAccount: maskBancoGuayaquilAccount(connection.bankAccount),
    bank: "BANCO_GUAYAQUIL",
    lastBankNoticeAt: notices[0]?.receivedAt ?? null,
  };
}

async function smartPayAccess(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, email: true },
  });
  return canOrganizeSmartPay(user);
}

router.use(authenticate, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/availability", async (req, res) => {
  return res.json({ allowed: await smartPayAccess(String(req.user!.id)) });
});
router.use(async (req, res, next) => {
  if (!await smartPayAccess(String(req.user!.id))) return res.sendStatus(403);
  next();
});

router.get("/connections", async (req, res) => {
  const connections = await prisma.smartPayConnection.findMany({
    where: { organizerId: String(req.user!.id) },
    orderBy: { createdAt: "desc" },
    select: publicConnection,
  });
  return res.json(connections.map(presentConnection));
});

router.post("/connections", async (req, res) => {
  const input = connectionSchema.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Datos de cuenta inválidos." });

  const domain = process.env.SMARTPAY_EMAIL_DOMAIN?.trim().toLowerCase();
  const alias = aliasSchema.safeParse(`bg-${randomBytes(12).toString("hex")}@${domain ?? ""}`);
  if (!alias.success) return res.sendStatus(503);

  try {
    const connection = await prisma.smartPayConnection.create({
      data: { ...input.data, organizerId: String(req.user!.id), emailAlias: alias.data },
      select: publicConnection,
    });
    return res.status(201).json(presentConnection(connection));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return res.status(409).json({ message: "No se pudo registrar esta cuenta." });
    }
    throw error;
  }
});

router.patch("/connections/:id/beneficiary-email", async (req, res) => {
  const input = z.object({ beneficiaryEmail: beneficiaryEmailSchema }).strict().safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Ingresa un correo del beneficiario válido." });

  const result = await prisma.smartPayConnection.updateMany({
    where: { id: String(req.params.id), organizerId: String(req.user!.id) },
    data: { beneficiaryEmail: input.data.beneficiaryEmail },
  });
  return res.sendStatus(result.count ? 204 : 404);
});

router.post("/connections/:id/activate", async (req, res) => {
  const input = activationSchema.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Confirma el abono de prueba e indica su referencia." });

  const connection = await prisma.smartPayConnection.findFirst({
    where: { id: String(req.params.id), organizerId: String(req.user!.id) },
    select: { id: true, status: true, verificationNotice: { select: { movement: { select: { reference: true } } } } },
  });
  if (!connection) return res.sendStatus(404);
  if (connection.status === "ACTIVE" && connection.verificationNotice?.movement?.reference === input.data.reference) {
    return res.sendStatus(204);
  }
  if (connection.status !== "PENDING") return res.sendStatus(409);

  const notice = await prisma.smartPayNotice.findFirst({
    where: { connectionId: connection.id, movement: { reference: input.data.reference } },
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (!notice) return res.status(409).json({ message: "La referencia no tiene un aviso recibido para esta cuenta." });

  const updated = await prisma.$transaction(async tx => {
    const organizerId = String(req.user!.id);
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${organizerId} FOR UPDATE`;
    const otherAccount = await tx.smartPayConnection.findFirst({
      where: { organizerId, status: "ACTIVE", id: { not: connection.id } },
      select: { id: true },
    });
    if (otherAccount) return null;
    return tx.smartPayConnection.updateMany({
      where: { id: connection.id, status: "PENDING" },
      data: { status: "ACTIVE", verifiedAt: new Date(), verificationNoticeId: notice.id },
    });
  });
  if (!updated) return res.status(409).json({ message: "Ya tienes una cuenta activa de Banco Guayaquil." });
  if (updated.count) return res.sendStatus(204);
  const current = await prisma.smartPayConnection.findUnique({
    where: { id: connection.id },
    select: { status: true, verificationNoticeId: true },
  });
  return res.sendStatus(current?.status === "ACTIVE" && current.verificationNoticeId === notice.id ? 204 : 409);
});

router.patch("/connections/:id/disable", async (req, res) => {
  const connectionId = String(req.params.id);
  const organizerId = String(req.user!.id);
  const status = await prisma.$transaction(async tx => {
    const [connection] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "SmartPayConnection"
      WHERE "id" = ${connectionId} AND "organizerId" = ${organizerId}
      FOR UPDATE
    `;
    if (!connection) return 404;
    const linkedEvent = await tx.event.findFirst({ where: { smartPayConnectionId: connectionId }, select: { id: true } });
    if (linkedEvent) return 409;
    await tx.smartPayConnection.update({ where: { id: connectionId }, data: { status: "DISABLED" } });
    return 204;
  });
  if (status === 409) return res.status(409).json({ message: "Desvincula la cuenta de todos sus eventos antes de darla de baja." });
  return res.sendStatus(status);
});

router.get("/events", async (req, res) => {
  const organizerId = String(req.user!.id);
  const events = await prisma.event.findMany({
    where: {
      userId: organizerId,
      OR: [{ publicationStatus: "published", eventDate: { gt: new Date() } }, { smartPayConnectionId: { not: null } }],
    },
    orderBy: [{ eventDate: "asc" }, { id: "asc" }],
    select: { id: true, title: true, eventDate: true, publicationStatus: true, smartPayConnectionId: true, smartPayPaused: true },
  });
  return res.json(events);
});

router.put("/events/:eventId", async (req, res) => {
  const input = z.object({ connectionId: z.uuid().nullable() }).strict().safeParse(req.body);
  if (!input.success) return res.sendStatus(400);
  const organizerId = String(req.user!.id);
  const eventId = String(req.params.eventId);
  const connectionId = input.data.connectionId;
  const status = await prisma.$transaction(async tx => {
    if (connectionId && !await lockActiveSmartPayConnection(tx, organizerId, connectionId)) return 409;
    const result = await tx.event.updateMany({
      where: { id: eventId, userId: organizerId },
      data: { smartPayConnectionId: connectionId },
    });
    return result.count ? 204 : 404;
  });
  if (status === 409) return res.status(409).json({ message: "Selecciona una conexión activa de tu organización." });
  return res.sendStatus(status);
});

router.patch("/events/:eventId/availability", async (req, res) => {
  const input = z.object({ paused: z.boolean() }).strict().safeParse(req.body);
  if (!input.success) return res.sendStatus(400);
  const where = { id: String(req.params.eventId), userId: String(req.user!.id) };
  const result = await prisma.event.updateMany({
    where: {
      ...where,
      ...(input.data.paused
        ? { smartPayConnectionId: { not: null } }
        : { eventDate: { gt: new Date() }, smartPayConnection: { status: "ACTIVE", organizerId: where.userId } }),
    },
    data: { smartPayPaused: input.data.paused },
  });
  if (result.count) return res.sendStatus(204);
  const event = await prisma.event.findFirst({ where, select: { id: true } });
  if (!event) return res.sendStatus(404);
  return res.status(409).json({ message: "SmartPay requiere una cuenta vinculada y activa para reactivarse." });
});

const uploadStatement = multer({ limits: { fileSize: 1024 * 1024, files: 1, fields: 0 } }).single("file");

router.post("/connections/:connectionId/statements", (req, res, next) => {
  uploadStatement(req, res, error => {
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ message: "Selecciona un solo extracto de hasta 1 MB." });
    }
    next(error);
  });
}, async (req, res) => {
  if (!req.file || !/\.(txt|xls)$/i.test(req.file.originalname)) {
    return res.status(400).json({ message: "Adjunta el extracto .txt o .xls de Banco Guayaquil." });
  }
  try {
    const result = await importSmartPayStatement(String(req.user!.id), String(req.params.connectionId), req.file.buffer.toString("utf8"));
    return result ? res.json(result) : res.sendStatus(404);
  } catch (error) {
    if (error instanceof InvalidBankStatement) return res.status(400).json({ message: error.message });
    throw error;
  }
});

router.get("/reconciliation", async (req, res) => {
  const page = z.coerce.number().int().min(1).max(10000).default(1).safeParse(req.query.page);
  if (!page.success) return res.sendStatus(400);
  return res.json(await listSmartPayReviews(String(req.user!.id), page.data));
});

router.get("/reconciliation/:attemptId", async (req, res) => {
  const review = await getSmartPayReview(String(req.user!.id), String(req.params.attemptId));
  return review ? res.json(review) : res.sendStatus(404);
});

router.post("/reconciliation/:attemptId/statement-finalize", async (req, res) => {
  const result = await retrySmartPayStatementCredit(String(req.user!.id), String(req.params.attemptId));
  return result ? res.json(result) : res.sendStatus(404);
});

router.post("/reconciliation/:attemptId/decision", async (req, res) => {
  const input = reviewDecisionSchema.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Completa la evidencia del abono o indica el motivo de rechazo." });

  const result = await recordSmartPayReview(String(req.user!.id), String(req.params.attemptId), input.data);
  if (result.status === "missing") return res.sendStatus(404);
  if (result.status === "conflict") return res.status(409).json({ reason: result.reason });
  return res.json(result.review);
});

router.post("/reconciliation/:attemptId/finalize", async (req, res) => {
  const result = await finalizeSmartPayReview(String(req.user!.id), String(req.params.attemptId));
  if (result.status === "missing") return res.sendStatus(404);
  if (result.status === "conflict") return res.status(409).json({ reason: result.reason });
  return res.json(result);
});

function authenticateWorker(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.SMARTPAY_EMAIL_SECRET?.trim();
  if (!secret || secret.length < 32) return res.sendStatus(503);
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(digest(req.get("Authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return res.sendStatus(401);
  }
  next();
}

smartPayEmailRoutes.post(
  "/email",
  authenticateWorker,
  express.raw({ type: "message/rfc822", limit: "256kb", inflate: false }),
  async (req, res) => {
    const alias = aliasSchema.safeParse(req.get("X-SmartPay-Recipient"));
    if (!alias.success || !Buffer.isBuffer(req.body) || !req.body.length) return res.sendStatus(400);

    const parsed = parseBancoGuayaquilEmail(req.body.toString("utf8"));
    const origin = req.get("X-SmartPay-Email-Origin") === "BANCO_GUAYAQUIL" ? "BANCO_GUAYAQUIL" : "UNVERIFIED";
    const result = await prisma.$transaction(async tx => {
      const connection = await tx.smartPayConnection.findUnique({
        where: { emailAlias: alias.data },
        select: { id: true, bankAccount: true },
      });
      if (!connection) return null;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"smartpay-email:" + connection.id}))`;

      const existing = await tx.smartPayNotice.findUnique({
        where: { connectionId_deliveryKey: { connectionId: connection.id, deliveryKey: parsed.deliveryKey } },
      });
      if (existing) return { duplicate: true, notice: existing };

      let movementId: string | undefined;
      const movement = parsed.movement;
      if (movement?.beneficiaryMasked === maskBancoGuayaquilAccount(connection.bankAccount)) {
        const stored = await tx.smartPayMovement.upsert({
          where: { connectionId_reference: { connectionId: connection.id, reference: movement.reference } },
          create: { ...movement, connectionId: connection.id },
          update: {},
        });
        if (stored.amountCents === movement.amountCents &&
            stored.occurredAt.getTime() === movement.occurredAt.getTime()) {
          movementId = stored.id;
        }
      }

      const notice = await tx.smartPayNotice.create({
        data: {
          connectionId: connection.id,
          deliveryKey: parsed.deliveryKey,
          status: movement ? "REVIEW_REQUIRED" : "UNPARSED",
          origin,
          movementId,
          parsedFields: movement && { ...movement, occurredAt: movement.occurredAt.toISOString() },
        },
      });
      return { duplicate: false, notice };
    });

    if (!result) return res.sendStatus(404);
    return res.status(result.duplicate ? 200 : 201).json({
      id: result.notice.id, status: result.notice.status, duplicate: result.duplicate,
    });
  },
);

export default router;
