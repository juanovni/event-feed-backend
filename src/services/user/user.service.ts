import type { Prisma } from "@prisma/client";
import prisma from "../../prisma/client";

const publicProfileSelect = {
  id: true,
  name: true,
  lastName: true,
  username: true,
  description: true,
  avatar: true,
  location: true,
  role: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

const privateProfileSelect = {
  email: true,
  phone: true,
  birthdate: true,
  gender: true,
  isVerified: true,
  categories: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

export const getUserById = async (id: string, viewerId: string) => {
  return prisma.user.findUnique({
    where: { id },
    select: {
      ...publicProfileSelect,
      ...(id === viewerId ? privateProfileSelect : {}),
    },
  });
};

export const getUsers = async () => {
  return prisma.user.findMany({
    select: { id: true, name: true, createdAt: true },
  });
};

export const getUserSuggestionsService = async (userId: string) => {
  const following = await prisma.follow.findMany({
    where: { followerId: userId },
    select: { followingId: true },
  });

  const followingIds = following.map(f => f.followingId);

  // Encuentra usuarios que no sigas (y que no seas tú mismo)
  const suggestions = await prisma.user.findMany({
    where: {
      id: { notIn: [...followingIds, userId] },
    },
    select: {
      id: true,
      name: true,
      username: true,
      avatar: true,
      role: true,
      followers: {
        where: { followerId: userId },
        select: { id: true },
      },
      following: {
        where: { followingId: userId },
        select: { id: true },
      },
    },
    take: 5, // límite de sugerencias
  });

  // Estructura del DTO
  return suggestions.map(user => ({
    id: user.id,
    name: user.name,
    username: user.username,
    rol: user.role,
    avatar: user.avatar,
    isFollowing: user.followers.length > 0,
    followsYou: user.following.length > 0,
  }));
};