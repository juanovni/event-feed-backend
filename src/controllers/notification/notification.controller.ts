import { getIO } from "../../socket/socket";
import type { Request, Response, RequestHandler } from "express";
import type { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";
import { NotificationService } from "../../services/notification/notification.service";
import { createNotificationDto } from "../../dtos/notification/notification.dto";

function scoped(handler: (req: Request, res: Response, where: Prisma.NotificationWhereInput, admin: boolean) => Promise<unknown>): RequestHandler {
  return async (req, res) => {
    try {
      const userId = String(req.user!.id);
      const actor = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
      if (!actor || (req.params.userId && req.params.userId !== userId)) return void res.sendStatus(403);
      const admin = actor.role === "admin";
      await handler(req, res, { userId, ...(admin ? {} : { adminOnly: false }) }, admin);
    } catch {
      res.status(503).json({ message: "No pudimos consultar tus avisos." });
    }
  };
}

export const NotificationController = {
  create: scoped(async (req, res, _where, admin) => {
    if (!admin) return res.sendStatus(403);
    const parsed = createNotificationDto.safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    res.status(201).json(await NotificationService.create(parsed.data));
  }),
  getByUser: scoped(async (_req, res, where) => {
    res.json(await prisma.notification.findMany({ where, orderBy: { createdAt: "desc" } }));
  }),
  inbox: scoped(async (req, res, where) => {
    const page = Number(req.query.page ?? 0);
    if (!Number.isInteger(page) || page < 0 || page > 10000) return res.sendStatus(400);
    const [rows, unread] = await prisma.$transaction([
      prisma.notification.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page * 20, take: 21,
        select: { id: true, title: true, message: true, href: true, isRead: true, createdAt: true, type: true } }),
      prisma.notification.count({ where: { ...where, isRead: false } }),
    ]);
    res.json({ items: rows.slice(0, 20), unread, more: rows.length > 20 });
  }),
  readAll: scoped(async (_req, res, where) => {
    await prisma.notification.updateMany({ where: { ...where, isRead: false }, data: { isRead: true } });
    res.sendStatus(204);
  }),
  markAsRead: scoped(async (req, res, where) => {
    const [item] = await prisma.notification.updateManyAndReturn({ where: { ...where, id: String(req.params.id) }, data: { isRead: true } });
    if (!item) return res.sendStatus(404);
    try { getIO().to("user_" + item.userId).emit("notification:updated", item); }
    catch { /* A disconnected client refreshes the inbox on reconnect. */ }
    res.json(item);
  }),
  delete: scoped(async (req, res, where) => {
    const deleted = await prisma.notification.deleteMany({ where: { ...where, id: String(req.params.id) } });
    res.sendStatus(deleted.count ? 204 : 404);
  }),
};
