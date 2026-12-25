import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "access_secret_key";
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "refresh_secret_key";

if (process.env.NODE_ENV === "production" && (
  !ACCESS_SECRET.trim() || !REFRESH_SECRET.trim() || ACCESS_SECRET === REFRESH_SECRET ||
  [ACCESS_SECRET, REFRESH_SECRET].some(secret => ["access_secret_key", "refresh_secret_key"].includes(secret.trim()))
)) {
  throw new Error("Configura JWT_ACCESS_SECRET y JWT_REFRESH_SECRET con valores propios y distintos.");
}

export const generateAccessToken = (userId: string) => {
  return jwt.sign({ id: userId }, ACCESS_SECRET, { expiresIn: "15m" });
};

export const generateRefreshToken = (userId: string) => {
  return jwt.sign({ id: userId }, REFRESH_SECRET, { expiresIn: "7d", jwtid: randomUUID() });
};

export const verifyAccessToken = (token: string) => {
  return jwt.verify(token, ACCESS_SECRET);
};

export const verifyRefreshToken = (token: string) => {
  return jwt.verify(token, REFRESH_SECRET);
};
