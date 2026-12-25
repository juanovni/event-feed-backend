import { Server as HttpServer } from "http";
import jwt from "jsonwebtoken";
import { Server, Socket } from "socket.io";

let io: Server | null = null;

export function initSocket(server: HttpServer) {
  io = new Server(server, {
    cors: {
      origin: process.env.NEXT_PUBLIC_APP_URL,
      methods: ["GET", "POST"],
    },
  });

  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      if (typeof token !== "string" || !process.env.JWT_ACCESS_SECRET) throw new Error();
      const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
      if (typeof payload === "string" || !payload.id || !payload.exp) throw new Error();
      socket.data.actor = String(payload.id);
      socket.data.expires = payload.exp * 1000;
      next();
    } catch {
      next(new Error("Inicia sesión para recibir avisos."));
    }
  });

  io.on("connection", (socket: Socket) => {
    const room = "user_" + socket.data.actor;
    socket.join(room);
    const timer = setTimeout(() => socket.disconnect(true), Math.min(2147483647, socket.data.expires - Date.now()));
    socket.on("join_user", () => socket.join(room));
    socket.on("leave_user", () => socket.leave(room));
    socket.on("disconnect", () => clearTimeout(timer));
  });
}

export function getIO() {
  if (!io) throw new Error("Socket.IO no inicializado");
  return io;
}
