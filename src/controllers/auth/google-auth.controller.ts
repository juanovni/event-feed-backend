import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import bcrypt from "bcrypt";
import { Request, Response } from "express";
import { OAuth2Client } from "google-auth-library";
import { z } from "zod";
import { generateAccessToken, generateRefreshToken } from "../../config/jwt";
import prisma from "../../prisma/client";

const google = new OAuth2Client();
const googleRequest = z.object({
  credential: z.string().min(1).max(8192),
  password: z.string().min(1).max(256).optional(),
}).strict();

const sessionUser = {
  id: true, name: true, lastName: true, username: true, avatar: true,
  role: true, email: true, gender: true, birthdate: true, description: true,
  phone: true, location: true, createdAt: true,
  categories: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

export async function googleLogin(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  const audience = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!audience) return res.status(503).json({ message: "El acceso con Google aún no está disponible." });

  const input = googleRequest.safeParse(req.body);
  if (!req.is("application/json") || !input.success) {
    return res.status(400).json({ message: "La solicitud de acceso con Google no es válida." });
  }

  const payload = await google.verifyIdToken({ idToken: input.data.credential, audience })
    .then(ticket => ticket.getPayload())
    .catch(() => undefined);
  const email = payload?.email?.trim().toLowerCase();
  if (!payload?.sub || !payload.email_verified || !email || !z.email().safeParse(email).success) {
    return res.status(401).json({ message: "No pudimos verificar tu cuenta de Google. Selecciónala de nuevo." });
  }

  const googleSubject = payload.sub;
  let account = await prisma.user.findUnique({ where: { googleSubject }, select: { id: true } });
  if (!account) {
    const matches = await prisma.user.findMany({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true, googleSubject: true, isVerified: true, password: true },
      take: 2,
    });
    const existing = matches[0];

    if (matches.length > 1 || existing?.googleSubject) {
      return res.status(409).json({ message: "Entra con tu correo y contraseña para acceder a tu cuenta existente." });
    }
    if (existing && !existing.isVerified) {
      return res.status(409).json({ message: "Completa el registro por correo antes de vincular tu cuenta de Google." });
    }
    if (existing) {
      const { password } = input.data;
      if (!password) {
        return res.status(409).json({
          code: "GOOGLE_LINK_REQUIRED",
          message: "Confirma la contraseña de TheNextTicket para vincular tu cuenta de Google.",
        });
      }
      if (Buffer.byteLength(password) > 72 || !await bcrypt.compare(password, existing.password)) {
        return res.status(401).json({
          code: "GOOGLE_LINK_PASSWORD_INVALID",
          message: "La contraseña de TheNextTicket es incorrecta.",
        });
      }
      const updated = await prisma.user.updateMany({
        where: { id: existing.id, googleSubject: null, isVerified: true, password: existing.password },
        data: { googleSubject },
      });
      account = updated.count ? existing : await prisma.user.findUnique({ where: { googleSubject }, select: { id: true } });
    } else {
      if (!email.endsWith("@gmail.com") && !payload.hd) {
        return res.status(409).json({ message: "Para este correo, crea tu cuenta con el registro por correo y luego vincula Google." });
      }
      try {
        account = await prisma.user.create({
          data: {
            email, googleSubject, isVerified: true,
            username: "google-" + randomBytes(8).toString("hex"),
            name: (payload.given_name ?? payload.name)?.slice(0, 120),
            lastName: payload.family_name?.slice(0, 120),
            password: await bcrypt.hash(randomBytes(32).toString("hex"), 10),
          },
          select: { id: true },
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
        account = await prisma.user.findUnique({ where: { googleSubject }, select: { id: true } });
      }
    }
  }

  if (!account) return res.status(409).json({ message: "La cuenta cambió. Vuelve a iniciar sesión con Google." });
  const accessToken = generateAccessToken(account.id);
  const refreshToken = generateRefreshToken(account.id);
  const user = await prisma.user.update({
    where: { id: account.id },
    data: { refreshToken },
    select: sessionUser,
  });
  return res.json({ user, accessToken, refreshToken });
}
