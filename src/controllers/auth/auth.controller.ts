
import { Request, Response } from "express";
import prisma from "../../prisma/client";
import bcrypt from "bcrypt";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from "../../config/jwt";
import { completeRegisterService, preRegisterService } from "../../services/user/registerUser.service";

const invalidCredentials = { message: "Credenciales incorrectas" };
// Keep password verification work comparable for missing and unverified accounts.
const dummyPasswordHash = bcrypt.hashSync("invalid-login-placeholder", 10);

export const preRegister = async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    const result = await preRegisterService(email, password);

    res.status(201).json(result);

  } catch (error: any) {
    res.status(400).json({
      message: error.message || "Error al registrar usuario",
    });
  }
};

export const register = async (req: Request, res: Response) => {
  try {
    const result = await completeRegisterService(req.body);

    res.status(201).json({
      user: {
        id: result.user.id,
        name: result.user.name,
        lastName: result.user.lastName,
        username: result.user.username,
        avatar: result.user.avatar,
        role: result.user.role,
        email: result.user.email,
        phone: result.user.phone,
        gender: result.user.gender,
        birthdate: result.user.birthdate,
        description: result.user.description,
        categories: result.user.categories,
        createdAt: result.user.createdAt,
      },
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    });

  } catch (error: any) {
    res.status(400).json({
      message: error.message || "Error al registrar usuario",
    });
  }
};

export const login = async (req: Request, res: Response) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string") {
    return res.status(400).json(invalidCredentials);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { email, isVerified: true },
      include: {
        categories: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    const valid = await bcrypt.compare(password, user?.password ?? dummyPasswordHash);
    if (!user || !valid) return res.status(400).json(invalidCredentials);

    const accessToken = generateAccessToken(user.id);
    const refreshToken = generateRefreshToken(user.id);

    await prisma.user.update({
      where: { id: user.id },
      data: { refreshToken },
    });

    res.json({
      user: {
        id: user.id,
        name: user.name,
        lastName: user.lastName,
        username: user.username,
        avatar: user.avatar,
        role: user.role,
        email: user.email,
        gender: user.gender,
        birthdate: user.birthdate,
        description: user.description,
        phone: user.phone,
        birhdate: user.birthdate,
        location: user.location,
        categories: user.categories,
        createdAt: user.createdAt,
      },
      accessToken,
      refreshToken,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Error al iniciar sesión" });
  }
};

export const refresh = async (req: Request, res: Response) => {
  const { refreshToken } = req.body;

  if (!refreshToken)
    return res.status(401).json({ message: "Token de actualización no proporcionado" });

  try {
    const payload = verifyRefreshToken(refreshToken) as { id: string };
    const userId = String(payload.id);
    const newAccessToken = generateAccessToken(userId);
    const newRefreshToken = generateRefreshToken(userId);

    const updated = await prisma.user.updateMany({
      where: { id: userId, refreshToken },
      data: { refreshToken: newRefreshToken },
    });

    if (updated.count !== 1) {
      return res.status(403).json({ message: "Refresh token inválido" });
    }

    return res.json({ accessToken: newAccessToken, refreshToken: newRefreshToken });
  } catch (error) {
    console.error(error);
    res.status(403).json({ message: "Refresh token inválido o expirado" });
  }
};

export const logout = async (req: Request, res: Response) => {
  const { refreshToken } = req.body;

  try {
    const payload = verifyRefreshToken(refreshToken) as { id: string };
    const updated = await prisma.user.updateMany({
      where: { id: String(payload.id), refreshToken },
      data: { refreshToken: null },
    });
    if (updated.count !== 1) {
      return res.status(403).json({ message: "Refresh token inválido" });
    }
    return res.json({ message: "Sesión cerrada correctamente" });
  } catch {
    res.status(400).json({ message: "Token inválido" });
  }
};
