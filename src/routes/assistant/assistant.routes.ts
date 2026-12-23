import express, { Router, type ErrorRequestHandler } from "express";
import { z } from "zod";
import { authenticate } from "../../middlewares/auth";
import prisma from "../../prisma/client";
import { answerPrivateAssistant } from "../../services/assistant/assistant-private.service";
import { answerAssistant } from "../../services/assistant/assistant.service";

const router = Router();
const requestSchema = z.object({
  message: z.string().trim().min(1).max(180),
  contextId: z.string().uuid().optional(),
  eventSlug: z.string().trim().min(1).max(180).regex(/^[\p{L}\p{N}_-]+$/u).optional(),
}).strict();

const windows = new Map<string, { count: number; until: number }>();
const maxWindows = 10_000;
let running = 0;

function allow(ip: string) {
  const now = Date.now();
  for (const [key, value] of windows) if (value.until <= now) windows.delete(key);
  const current = windows.get(ip);
  if (current) return ++current.count <= 30;
  if (windows.size >= maxWindows) return false;
  windows.set(ip, { count: 1, until: now + 60_000 });
  return true;
}

const bodyParser = express.json({ limit: "2kb" });
const runMessage = (privateMode: boolean): express.RequestHandler => async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (process.env.ASSISTANT_PUBLIC_ENABLED !== "true") return res.status(503).json({ message: "El asistente no está disponible." });
  if (!allow(req.ip ?? "unknown")) return res.status(429).json({ message: "Espera un momento antes de enviar otra consulta." });
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Escribe una consulta de hasta 180 caracteres." });
  let actor: string | undefined;
  if (privateMode) {
    actor = String(req.user!.id);
    const user = await prisma.user.findUnique({ where: { id: actor }, select: { id: true } });
    if (!user) return res.status(401).json({ message: "Inicia sesión nuevamente." });
  }
  if (running >= 8) return res.status(503).json({ message: "El asistente está ocupado. Puedes explorar los eventos." });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_500);
  const onClose = () => { if (!res.writableEnded) controller.abort(); };
  res.on("close", onClose);
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error("Assistant timeout"));
    controller.signal.addEventListener("abort", onAbort, { once: true });
  });
  running++;
  const operation = actor
    ? answerPrivateAssistant(actor, parsed.data.message, parsed.data.contextId, parsed.data.eventSlug, controller.signal)
    : answerAssistant(parsed.data.message, parsed.data.contextId, parsed.data.eventSlug, controller.signal);
  void operation.finally(() => { running--; }).catch(() => {});
  try {
    const reply = await Promise.race([operation, aborted]);
    if (!res.writableEnded && !res.destroyed) return res.json(reply);
  } catch {
    if (!res.writableEnded && !res.destroyed) return res.status(503).json({ message: "No pude responder ahora. Puedes continuar en Explorar." });
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener("abort", onAbort);
    res.off("close", onClose);
  }
};

router.post("/messages", bodyParser, runMessage(false));
router.post("/private/messages", (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); }, authenticate, bodyParser, runMessage(true));

const invalidBody: ErrorRequestHandler = (error, _req, res, next) => {
  if (error?.type === "entity.too.large" || error?.type === "entity.parse.failed") {
    res.set("Cache-Control", "no-store");
    res.status(error.type === "entity.too.large" ? 413 : 400).json({ message: "Consulta inválida. Escribe hasta 180 caracteres." });
    return;
  }
  next(error);
};
router.use(invalidBody);

export default router;
