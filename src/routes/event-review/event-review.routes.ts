import { Router } from "express";
import { z } from "zod";
import prisma from "../../prisma/client";
import { authenticate } from "../../middlewares/auth";
import { calculateSettlement, settlementRates, type PlatformCommission } from "../../services/settlement/settlement.service";
import { calculateTicketLineAmounts } from "../../services/ticket/ticket-line-amounts";

const router = Router();
const commissionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("percent"), value: z.number().int().min(0).max(1_000_000) }),
  z.object({ type: z.literal("fixed"), value: z.number().int().min(0).max(2147483647) }),
]);
const rejectionSchema = z.object({ note: z.string().trim().min(1).max(1000) });

const select = {
  id: true, slug: true, title: true, description: true, location: true, city: true, venue: true, address: true,
  lat: true, log: true, mediaType: true, mediaUrl: true, eventDate: true, endDate: true, categoryId: true,
  publicationStatus: true, submittedCommissionValue: true, platformCommissionType: true,
  platformCommissionValue: true, platformCommissionTaxRate: true, reviewNote: true, reviewedAt: true,
  updatedAt: true, user: { select: { name: true, username: true } },
  eventTicketTypes: { select: { id: true, name: true, price: true, quantity: true, validUntil: true, tableDetails: true } },
} as const;

async function estimateTickets(
  event: { platformCommissionTaxRate: unknown; eventTicketTypes: { id: string; name: string; price: number }[] },
  commission: PlatformCommission,
) {
  const rates = await settlementRates();
  if (event.platformCommissionTaxRate !== null) {
    rates.commissionTaxRate = Number(event.platformCommissionTaxRate);
  }
  const rawTax = process.env.TICKET_TAX_RATE;
  const taxRate = Number(rawTax);
  if (!rawTax || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) {
    throw new Error("La tasa de IVA no está disponible.");
  }
  return event.eventTicketTypes.map(ticket => {
    const { subtotal, tax } = calculateTicketLineAmounts(ticket.price, 1, taxRate);
    const { buyerTotal, commissionCents, commissionTaxCents, estimatedProcessingCents } =
      calculateSettlement(subtotal, tax, rates, commission, subtotal > 0 ? 1 : 0);
    const platformFee = commissionCents + commissionTaxCents;
    return {
      id: ticket.id, name: ticket.name, buyerTotal, platformFee, processingFee: estimatedProcessingCents,
      organizerNet: buyerTotal - platformFee - estimatedProcessingCents,
    };
  });
}

router.use(authenticate);

router.get("/submission-commission", async (_req, res) => {
  try {
    const rates = await settlementRates();
    return res.json({
      value: Math.round(rates.commissionRate * 1_000_000),
      taxValue: Math.round(rates.commissionTaxRate * 1_000_000),
    });
  } catch {
    return res.status(503).json({ message: "La comisión vigente no está disponible." });
  }
});

router.use("/mine", async (req, res, next) => {
  const user = await prisma.user.findUnique({ where: { id: String(req.user!.id) }, select: { role: true } });
  if (user?.role !== "publisher" && user?.role !== "admin") return res.status(403).json({ message: "No autorizado." });
  next();
});

router.get("/mine", async (req, res) => {
  const items = await prisma.event.findMany({
    where: { userId: String(req.user!.id) },
    select: { ...select, smartPayConnectionId: true, smartPayPaused: true },
    orderBy: { updatedAt: "desc" },
  });
  return res.json(items);
});

router.get("/mine/:id/estimate", async (req, res) => {
  const event = await prisma.event.findFirst({
    where: { id: req.params.id, userId: String(req.user!.id), publicationStatus: "awaiting_organizer" },
    select,
  });
  if (!event || !event.platformCommissionType || event.platformCommissionValue === null) return res.sendStatus(404);
  try {
    return res.json(await estimateTickets(event, { type: event.platformCommissionType, value: event.platformCommissionValue }));
  } catch {
    return res.status(409).json({ message: "No se pudo estimar la liquidación de la propuesta." });
  }
});

router.post("/mine/:id/accept", async (req, res) => {
  const event = await prisma.event.findFirst({
    where: {
      id: req.params.id, userId: String(req.user!.id),
      publicationStatus: "awaiting_organizer", eventDate: { gt: new Date() },
    },
    select,
  });
  if (!event || !event.platformCommissionType || event.platformCommissionValue === null
      || req.body?.updatedAt !== event.updatedAt.toISOString()) {
    return res.status(409).json({ message: "La propuesta cambió o ya no está disponible." });
  }
  try {
    await estimateTickets(event, { type: event.platformCommissionType, value: event.platformCommissionValue });
  } catch {
    return res.status(409).json({ message: "La propuesta requiere una nueva revisión." });
  }
  const updated = await prisma.event.updateMany({
    where: { id: event.id, publicationStatus: "awaiting_organizer", updatedAt: event.updatedAt, eventDate: { gt: new Date() }, user: { role: { in: ["publisher", "admin"] } } },
    data: { publicationStatus: "published", publishedAt: new Date() },
  });
  if (updated.count !== 1) return res.status(409).json({ message: "La propuesta ya no está disponible." });
  return res.json({ publicationStatus: "published" });
});

router.use("/admin", async (req, res, next) => {
  const actor = await prisma.user.findUnique({ where: { id: String(req.user!.id) }, select: { role: true } });
  if (actor?.role !== "admin") return res.status(403).json({ message: "No autorizado." });
  next();
});

router.get("/admin", async (_req, res) => {
  const items = await prisma.event.findMany({
    where: { publicationStatus: { not: "published" } },
    select,
    orderBy: { updatedAt: "desc" },
  });
  return res.json(items);
});

router.post("/admin/:id/:action", async (req, res) => {
  const { id, action } = req.params;
  if (!["preview", "approve", "return"].includes(action)) return res.sendStatus(404);
  const event = await prisma.event.findFirst({
    where: { id, publicationStatus: action === "return" ? { in: ["in_review", "awaiting_organizer"] } : "in_review" },
    select,
  });
  if (!event) return res.status(409).json({ message: "El evento ya no está en revisión." });

  if (action !== "preview" && req.body?.updatedAt !== event.updatedAt.toISOString()) {
    return res.status(409).json({ message: "Actualiza la bandeja antes de continuar." });
  }
  const where = { id, publicationStatus: event.publicationStatus, updatedAt: event.updatedAt };
  const review = { reviewedBy: String(req.user!.id), reviewedAt: new Date() };
  if (action === "return") {
    const parsed = rejectionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Escribe un motivo para devolver el evento." });
    const updated = await prisma.event.updateMany({
      where, data: { ...review, publicationStatus: "changes_requested", reviewNote: parsed.data.note },
    });
    if (updated.count !== 1) return res.status(409).json({ message: "El evento cambió durante la revisión." });
    return res.json({ publicationStatus: "changes_requested" });
  }

  const parsed = commissionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "La comisión indicada no es válida." });
  if (event.eventDate <= new Date()) return res.status(409).json({ message: "El evento debe tener una fecha futura." });

  const commission = parsed.data;
  let estimates;
  try {
    estimates = await estimateTickets(event, commission);
  } catch {
    return res.status(400).json({ message: "No se pudo calcular la estimación. Verifica que la comisión no supere lo disponible por entrada." });
  }
  if (action === "preview") return res.json(estimates);

  const matchesSubmission = commission.type === "percent" && commission.value === event.submittedCommissionValue;
  const publicationStatus = matchesSubmission ? "published" : "awaiting_organizer";
  const updated = await prisma.event.updateMany({
    where: { ...where, user: { role: { in: ["publisher", "admin"] } } },
    data: {
      ...review, publicationStatus, reviewNote: null,
      platformCommissionType: commission.type, platformCommissionValue: commission.value,
      platformCommissionTaxRate: event.platformCommissionTaxRate,
      publishedAt: matchesSubmission ? review.reviewedAt : null,
    },
  });
  if (updated.count !== 1) return res.status(409).json({ message: "El evento cambió durante la revisión." });
  return res.json({ publicationStatus });
});

export default router;
