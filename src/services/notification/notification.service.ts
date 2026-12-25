import prisma from "../../prisma/client";
import { CreateNotificationDto } from "../../dtos/notification/notification.dto";
import { getIO } from "../../socket/socket";

export const NotificationService = {
  async create(data: CreateNotificationDto) {
    const notification = await prisma.notification.create({ data });

    // Emitir evento en tiempo real a la sala del usuario
    try {
      const io = getIO();
      // Emite solo al usuario destino
      io.to(`user_${notification.userId}`).emit("notification:new", notification);
      // opcional: emitir contadores globales
      io.to(`user_${notification.userId}`).emit("notification:count", { userId: notification.userId });
    } catch (err) {
      console.warn("Socket emit falló:", (err as Error).message);
    }

    return notification;
  },
};
