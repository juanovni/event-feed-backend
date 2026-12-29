import { presentSupportPurchase, supportPurchaseSelect } from "../../services/support/support-purchase";
import { metricsQuery, supportMetrics } from "../../services/support/support-metrics";
import { caseNotice } from "../../services/notification/case-notices";
import { Router, type Request, type Response, type RequestHandler } from "express";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth";
import prisma from "../../prisma/client";
import {
  addCustomerMessage, CaseError, categories, changeCase, changeSchema, newCase,
  priorities, safeBody, statuses, summary, textWarning,
} from "../../services/support/support.service";

const router = Router();
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); }, authenticate);

function endpoint(admin: boolean, handle: (req: Request, res: Response, actor: string) => Promise<unknown>): RequestHandler {
  return async (req, res) => {
    try {
      const actor = String(req.user!.id);
      const user = await prisma.user.findUnique({ where: { id: actor }, select: { role: true } });
      if (!user || (admin && user.role !== "admin")) return void res.sendStatus(403);
      await handle(req, res, actor);
    } catch (error) {
      if (error instanceof CaseError) return void res.status(error.status).json({ message: error.message });
      if (error instanceof z.ZodError) return void res.status(400).json({ message: textWarning });
      if (["P2025", "P2002"].includes((error as { code?: string })?.code ?? ""))
        return void res.status(409).json({ message: "El caso cambió o ya existe otro caso activo. Actualiza la bandeja." });
      res.status(503).json({ message: "No pudimos confirmar la operación. Actualiza la bandeja antes de repetirla." });
    }
  };
}

router.get("/admin/metrics", endpoint(true, async (req, res) => {
  const filter = metricsQuery.safeParse(req.query);
  if (!filter.success) return res.status(400).json({ message: "Filtros de métricas inválidos." });
  res.json(await supportMetrics(filter.data));
}));

const filters = z.object({
  status: z.union([statuses, z.literal("active")]).optional(), priority: priorities.optional(), code: z.string().max(16).optional(),
  page: z.coerce.number().int().min(0).max(10000).default(0),
});
router.get("/purchases", endpoint(false, async (req, res, actor) => {
  const { page } = z.object({ page: filters.shape.page }).parse(req.query);
  const rows = await prisma.ticket.findMany({
    where: { userId: actor }, select: supportPurchaseSelect,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: page * 20, take: 21,
  });
  res.json({ items: rows.slice(0, 20).map(presentSupportPurchase), more: rows.length > 20 });
}));

const codeParam = z.string().regex(/^TNT-[A-F0-9]{12}$/);
for (const admin of [false, true]) {
  const path = admin ? "/admin/cases" : "/cases";
  router.get(path, endpoint(admin, async (req, res, actor) => {
    const { page, code, priority, status } = filters.parse(req.query);
    const rows = await prisma.supportCase.findMany({
      where: { ...(admin ? {} : { ownerId: actor }), status: status === "active" ? { not: "RESOLVED" } : status, priority, code: code?.toUpperCase() || undefined },
      orderBy: admin ? [{ priority: "desc" }, { updatedAt: "desc" }, { code: "asc" }]
        : [{ updatedAt: "desc" }, { code: "asc" }],
      skip: page * 20, take: 21,
    });
    res.json({ items: rows.slice(0, 20).map(row => summary(row, actor, admin)), more: rows.length > 20 });
  }));
  router.get(path + "/:code", endpoint(admin, async (req, res, actor) => {
    const code = codeParam.parse(req.params.code);
    const row = await prisma.supportCase.findFirst({
      where: { code, ...(admin ? {} : { ownerId: actor }) },
      include: { entries: { orderBy: { id: "asc" }, select: { id: true, body: true, kind: true, createdAt: true, delivery: true } },
        purchase: { select: supportPurchaseSelect },
        owner: { select: { id: true, name: true, lastName: true, username: true, avatar: true, email: true, phone: true,
          _count: { select: { Ticket: { where: { isPaid: true } } } } } },
        assignee: { select: { id: true, name: true, lastName: true, username: true, avatar: true } },
      },
    });
    if (!row) return res.sendStatus(404);
    const customer = admin && row.owner ? {
      id: row.owner.id, name: row.owner.name, lastName: row.owner.lastName, username: row.owner.username,
      avatar: row.owner.avatar, email: row.owner.email, phone: row.owner.phone, purchaseCount: row.owner._count.Ticket,
    } : null;
    res.json({ ...summary(row, actor, admin),
      purchase: row.purchase && row.purchase.userId === row.ownerId ? presentSupportPurchase(row.purchase) : null,
      entries: row.entries.map(entry =>
      entry.kind === "resolution" || entry.kind === "overdue" ? { ...entry, kind: "system" } : entry), ...(admin ? { agent: row.assignee?.username, customer, assignee: row.assignee } : {}) });
  }));
}

router.post("/cases", endpoint(false, async (req, res, actor) => {
  const { category, body, purchaseId } = z.object({ category: categories, body: safeBody, purchaseId: z.string().min(1).max(128).nullable().optional() }).strict().parse(req.body);
  const row = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"support:" + actor}))`;
    const recent = await tx.supportCase.count({ where: { ownerId: actor, createdAt: { gt: new Date(Date.now() - 3600000) } } });
    if (recent >= 5) throw new CaseError(429, "Ya creaste cinco casos esta hora. Continúa en un caso existente.");
    if (purchaseId && !await tx.ticket.findFirst({ where: { id: purchaseId, userId: actor }, select: { id: true } }))
      throw new CaseError(404, "Compra no encontrada.");
    const created = await tx.supportCase.create({
      data: { ...newCase(body, category), ownerId: actor, purchaseId, entries: { create: { kind: "customer", body } } },
      include: { purchase: { select: supportPurchaseSelect } },
    });
    await caseNotice(tx, created, created.priority === "URGENT" ? "urgent" : "customer");
    return created;
  });
  res.status(201).json({ ...summary(row, actor, false), purchase: row.purchase ? presentSupportPurchase(row.purchase) : null });
}));

router.post("/cases/:code/messages", endpoint(false, async (req, res, actor) => {
  const { version, body } = z.object({ version: z.number().int().positive(), body: safeBody }).strict().parse(req.body);
  const code = codeParam.parse(req.params.code);
  await prisma.$transaction(async tx => {
    const row = await tx.supportCase.findFirst({ where: { code, ownerId: actor } });
    if (!row) throw new CaseError(404, "Caso no encontrado.");
    if (row.version !== version) throw new CaseError(409, "Hay novedades en tu caso. Revísalas antes de enviar.");
    const recent = await tx.supportEntry.count({ where: {
      caseCode: code, kind: "customer", createdAt: { gt: new Date(Date.now() - 60000) },
    } });
    if (recent >= 15) throw new CaseError(429, "Espera un momento antes de volver a escribir.");
    await addCustomerMessage(tx, row, body);
  });
  res.sendStatus(204);
}));

router.patch("/admin/cases/:code", endpoint(true, async (req, res, actor) => {
  await changeCase(codeParam.parse(req.params.code), actor, changeSchema.parse(req.body));
  res.sendStatus(204);
}));
export default router;
