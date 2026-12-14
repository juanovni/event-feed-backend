import { Router, type Response } from "express";
import { z } from "zod";
import { AdmissionPolicyError, getAdmissionPolicy, saveAdmissionPolicy, saveAdmissionSession } from "../../services/admission/admission-policy.service";
import { AdmissionReversalError, getAdmissionReversal, reverseAdmission } from "../../services/admission/admission-reversal.service";
import { getAdmissionStatistics } from "../../services/admission/admission-statistics.service";
import { authenticate } from "../../middlewares/auth";
import prisma from "../../prisma/client";
import { AdmissionAccessDenied, getAdmissionSchedule, getRedeemReceipt, acceptAssignment, getAssignments, inviteStaff, listPasses, listStaff, redeemPass, revokeStaff, scanHistory } from "../../services/admission/admission.service";

const router = Router();
router.use(authenticate);

router.get("/managed-events", async (req, res) => {
  const id = String(req.user!.id);
  const user = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  if (user?.role !== "admin" && user?.role !== "publisher") return res.json([]);
  const events = await prisma.event.findMany({
    where: user.role === "admin" ? {} : { userId: id },
    select: { id: true, title: true, eventDate: true, user: { select: { name: true, username: true } } },
    orderBy: { eventDate: "desc" },
  });
  return res.json(events);
});
router.get("/redemption-status", async (req, res) => {
  const passes = await prisma.admissionPass.findMany({
    where: { userId: String(req.user!.id), redeemedAt: { not: null } },
    select: {
      ticketItem: { select: { ticketId: true } },
      attendance: { select: { eventId: true } },
    },
  });
  const counts: Record<string, number> = {};
  for (const pass of passes) {
    const key = pass.ticketItem?.ticketId ?? (pass.attendance ? `attendance-${pass.attendance.eventId}` : null);
    if (key) counts[key] = (counts[key] ?? 0) + 1;
  }
  return res.json(counts);
});
router.get("/assignments", async (req, res) => res.json(await getAssignments(String(req.user!.id))));
router.post("/assignments/:id/accept", async (req, res) => {
  try { await acceptAssignment(String(req.user!.id), String(req.params.id)); return res.json({ ok: true }); }
  catch { return res.status(400).json({ message: "No se pudo aceptar la invitación." }); }
});
router.get("/passes/:accessId", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { return res.json(await listPasses(String(req.user!.id), String(req.params.accessId))); }
  catch { return res.status(404).json({ message: "Acceso no encontrado." }); }
});
router.get("/events/:eventId/staff", async (req, res) => {
  try { return res.json(await listStaff(String(req.user!.id), String(req.params.eventId))); }
  catch { return res.status(403).json({ message: "No autorizado." }); }
});
router.post("/events/:eventId/staff", async (req, res) => {
  try { return res.status(201).json(await inviteStaff(String(req.user!.id), String(req.params.eventId), req.body.email)); }
  catch (error) { return res.status(400).json({ message: error instanceof Error ? error.message : "No se pudo crear la invitación." }); }
});
router.delete("/events/:eventId/staff/:id", async (req, res) => {
  try { await revokeStaff(String(req.user!.id), String(req.params.eventId), String(req.params.id)); return res.json({ ok: true }); }
  catch { return res.status(400).json({ message: "No se pudo revocar el acceso." }); }
});
router.get("/events/:eventId/history", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { return res.json(await scanHistory(String(req.user!.id), String(req.params.eventId))); }
  catch { return res.status(403).json({ message: "No autorizado." }); }
});
const localTime = z.string().max(32);
const reason = z.string().trim().min(1).max(500);
const eventPolicy = z.object({
  timeZone: z.string().trim().min(1).max(100),
  expires: localTime.nullable(), opens: localTime.nullable(), closes: localTime.nullable(),
  extendExisting: z.boolean().default(false), reason,
});
const sessionPolicy = z.object({
  name: z.string().trim().min(1).max(100), opens: localTime, closes: localTime,
  ticketTypeIds: z.array(z.string().min(1)).max(100), reason,
});

function policyError(res: Response, error: unknown) {
  if (error instanceof AdmissionPolicyError) return res.status(400).json({ message: error.message });
  return redemptionError(res, error);
}

router.get("/events/:eventId/admission-policy", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { return res.json(await getAdmissionPolicy(String(req.user!.id), String(req.params.eventId))); }
  catch (error) { return policyError(res, error); }
});
router.put("/events/:eventId/admission-policy", async (req, res) => {
  const input = eventPolicy.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Completa la zona horaria y el motivo del cambio." });
  try { return res.json(await saveAdmissionPolicy(String(req.user!.id), String(req.params.eventId), input.data)); }
  catch (error) { return policyError(res, error); }
});
router.put("/events/:eventId/admission-sessions/:sessionId", async (req, res) => {
  const input = sessionPolicy.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: "Completa el nombre, el horario y el motivo de la sesión." });
  try {
    return res.json(await saveAdmissionSession(String(req.user!.id), String(req.params.eventId),
      req.params.sessionId === "new" ? null : String(req.params.sessionId), input.data));
  } catch (error) { return policyError(res, error); }
});

const isAttemptId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function redemptionError(res: Response, error: unknown) {
  if (error instanceof AdmissionAccessDenied) return res.status(403).json({ message: "No autorizado." });
  return res.status(500).json({ message: "No se pudo confirmar el canje." });
}

function reversalError(res: Response, error: unknown) {
  if (error instanceof AdmissionReversalError) return res.status(error.status).json({ message: error.message });
  if (error instanceof AdmissionAccessDenied) return res.status(403).json({ message: "No autorizado." });
  return res.status(500).json({ message: "No se pudo confirmar la reversión." });
}

router.post("/events/:eventId/history/:scanId/reversal", async (req, res) => {
  const parsed = reason.safeParse(req.body?.reason);
  if (!parsed.success) return res.status(400).json({ message: "Indica el motivo de la reversión." });
  try { return res.json(await reverseAdmission(String(req.user!.id), String(req.params.eventId), String(req.params.scanId), parsed.data)); }
  catch (error) { return reversalError(res, error); }
});

router.get("/events/:eventId/history/:scanId/reversal", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const receipt = await getAdmissionReversal(String(req.user!.id), String(req.params.eventId), String(req.params.scanId));
    return receipt ? res.json(receipt) : res.status(404).json({ message: "La reversión aún no figura en el historial." });
  } catch (error) { return reversalError(res, error); }
});

router.get("/events/:eventId/attendance-statistics", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { return res.json(await getAdmissionStatistics(String(req.user!.id), String(req.params.eventId))); }
  catch (error) {
    if (error instanceof AdmissionAccessDenied) return res.status(403).json({ message: "No autorizado." });
    return res.status(500).json({ message: "No se pudieron actualizar las estadísticas." });
  }
});

router.get("/events/:eventId/admission-schedule", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { return res.json(await getAdmissionSchedule(String(req.user!.id), String(req.params.eventId))); }
  catch (error) { return redemptionError(res, error); }
});

router.post("/events/:eventId/redeem", async (req, res) => {
  const { token, attemptId, sessionId } = req.body ?? {};
  if (attemptId !== undefined && !isAttemptId(attemptId)) {
    return res.status(400).json({ message: "Identificador de intento inválido." });
  }
  if (sessionId !== undefined && sessionId !== null && !isAttemptId(sessionId)) {
    return res.status(400).json({ message: "Sesión de ingreso inválida." });
  }
  try { return res.json(await redeemPass(String(req.user!.id), String(req.params.eventId), token, attemptId, sessionId ?? undefined)); }
  catch (error) { return redemptionError(res, error); }
});

router.get("/events/:eventId/redeem/:attemptId", async (req, res) => {
  const { attemptId, eventId } = req.params;
  if (!isAttemptId(attemptId)) return res.status(400).json({ message: "Identificador de intento inválido." });
  res.set("Cache-Control", "no-store");
  try {
    const receipt = await getRedeemReceipt(String(req.user!.id), String(eventId), attemptId);
    return receipt ? res.json(receipt) : res.status(404).json({ message: "Intento aún no registrado." });
  } catch (error) { return redemptionError(res, error); }
});
export default router;
