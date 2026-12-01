import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth";
import prisma from "../../prisma/client";
import { sendOrganizerInvitation } from "../../services/notification/email.service";

const router = Router();
const emailSchema = z.email().trim().toLowerCase();
const organizerSchema = z.object({ email: emailSchema, name: z.string().trim().min(1).max(120) });
const changeSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("active") }),
  z.object({ status: z.literal("revoked"), reason: z.string().trim().min(1).max(500) }),
]);

router.use(authenticate, async (req, res, next) => {
  const actor = await prisma.user.findUnique({ where: { id: String(req.user!.id) }, select: { role: true } });
  if (actor?.role !== "admin") return res.status(403).json({ message: "No autorizado." });
  next();
});

router.get("/", async (_req, res) => {
  const [access, publishers] = await Promise.all([
    prisma.organizerAccess.findMany({ orderBy: { updatedAt: "desc" } }),
    prisma.user.findMany({ where: { role: "publisher" }, select: { email: true, name: true, username: true, isVerified: true } }),
  ]);
  const accounts = await prisma.user.findMany({
    where: { email: { in: access.map(item => item.email), mode: "insensitive" } },
    select: { email: true, isVerified: true },
  });
  const registered = new Map(accounts.map(account => [account.email.toLowerCase(), account.isVerified]));
  const entries = new Map<string, { email: string; name: string; status: "pending" | "active" | "revoked"; updatedAt: Date | null; verified: boolean }>(access.map(item => [item.email, {
    ...item,
    verified: registered.get(item.email) ?? false,
  }]));
  for (const user of publishers) {
    const email = user.email.toLowerCase();
    if (!entries.has(email)) entries.set(email, {
      email, name: user.name || user.username, status: "active", updatedAt: null,
      verified: user.isVerified,
    });
  }
  return res.json([...entries.values()]);
});

router.post("/", async (req, res) => {
  const parsed = organizerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Escribe un nombre y un correo válidos." });
  const { email, name } = parsed.data;
  const actorId = String(req.user!.id);
  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"organizer-access:" + email}))`;
    const users = await tx.user.findMany({ where: { email: { equals: email, mode: "insensitive" } } });
    if (users.length > 1 || users[0]?.role === "admin") return null;
    const user = users[0];
    const existing = await tx.organizerAccess.findUnique({ where: { email } });
    if (existing) return existing.status === "pending" && !user?.isVerified ? existing : null;
    const status = user?.isVerified || user?.role === "publisher" ? "active" : "pending";
    if (status === "active" && user?.role === "user") {
      await tx.user.update({ where: { id: user.id, role: "user" }, data: { role: "publisher" } });
    }
    return tx.organizerAccess.create({
      data: { email, name, status, changes: { create: { actorId, status } } },
    });
  });
  if (!result) return res.status(409).json({ message: "El correo ya tiene un registro de acceso o pertenece a una cuenta administrativa." });

  let invitationSent = false;
  if (result.status === "pending") {
    try {
      await sendOrganizerInvitation(email);
      invitationSent = true;
    } catch {
      // The pending invitation can be resent without changing access.
    }
  }
  return res.status(201).json({ ...result, invitationSent });
});

router.get("/:email", async (req, res) => {
  const email = emailSchema.safeParse(req.params.email);
  if (!email.success) return res.sendStatus(400);
  const [entry, user] = await Promise.all([
    prisma.organizerAccess.findUnique({
      where: { email: email.data },
      include: { changes: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] } },
    }),
    prisma.user.findFirst({
      where: { email: { equals: email.data, mode: "insensitive" } },
      select: { id: true, role: true },
    }),
  ]);
  if (!entry && user?.role !== "publisher") return res.sendStatus(404);

  const now = new Date();
  const events = user ? await prisma.event.findMany({
    where: {
      userId: user.id, publicationStatus: "published",
      OR: [{ eventDate: { gte: now } }, { endDate: { gte: now } }],
    },
    select: {
      id: true, title: true, eventDate: true,
      TicketItem: { where: { ticket: { isPaid: true } }, select: { quantity: true } },
      _count: { select: { accessAssignments: { where: { status: "accepted", userId: { not: user.id } } } } },
    },
    orderBy: { eventDate: "asc" },
  }) : [];
  const changes = entry?.changes ?? [];
  const actors = await prisma.user.findMany({
    where: { id: { in: changes.map(change => change.actorId) } },
    select: { id: true, name: true, username: true },
  });
  const actorNames = new Map(actors.map(actor => [actor.id, actor.name || actor.username]));
  return res.json({
    events: events.map(({ id, title, eventDate, TicketItem, _count }) => ({
      id, title, eventDate, sold: TicketItem.reduce((total, item) => total + item.quantity, 0),
      accessStaff: _count.accessAssignments,
    })),
    history: changes.map(change => ({ ...change, actor: actorNames.get(change.actorId) ?? change.actorId })),
  });
});

router.patch("/:email", async (req, res) => {
  const email = emailSchema.safeParse(req.params.email);
  const parsed = changeSchema.safeParse(req.body);
  if (!email.success || !parsed.success) return res.status(400).json({ message: "Indica un estado válido y el motivo de la revocación." });
  const actorId = String(req.user!.id);
  const change = parsed.data;
  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"organizer-access:" + email.data}))`;
    const entry = await tx.organizerAccess.findUnique({ where: { email: email.data } });
    const users = await tx.user.findMany({ where: { email: { equals: email.data, mode: "insensitive" } } });
    const user = users[0];
    if (users.length > 1 || user?.role === "admin" || (!entry && user?.role !== "publisher")) return null;
    if (change.status === "active" && !user?.isVerified) return null;
    if (entry?.status === change.status) return entry;

    if (user) {
      await tx.user.update({
        where: { id: user.id, role: { not: "admin" } },
        data: { role: change.status === "active" ? "publisher" : "user" },
      });
      if (change.status === "revoked") {
        await tx.eventAccessAssignment.updateMany({
          where: { userId: user.id, event: { userId: user.id }, status: { in: ["pending", "accepted"] } },
          data: { status: "revoked", revokedAt: new Date() },
        });
      }
    }
    const audit = { actorId, status: change.status, reason: change.status === "revoked" ? change.reason : null };
    return tx.organizerAccess.upsert({
      where: { email: email.data },
      create: { email: email.data, name: user?.name || user?.username || email.data, status: change.status, changes: { create: audit } },
      update: { status: change.status, changes: { create: audit } },
    });
  });
  if (!result) return res.status(409).json({ message: "El cambio requiere una cuenta compatible. Para activar el acceso, el correo debe estar verificado." });
  return res.json(result);
});

export default router;
