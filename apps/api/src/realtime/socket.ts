import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import { SOCKET_EVENTS } from "@relayflow/shared";
import { env } from "../config/env.js";

let io: SocketIOServer | null = null;

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGIN,
      methods: ["GET", "POST"],
    },
  });

  io.on("connection", (socket) => {
    socket.on(SOCKET_EVENTS.JOIN_RUN, (runId: string) => {
      if (typeof runId === "string" && runId.length > 0) {
        socket.join(`run:${runId}`);
      }
    });

    socket.on(SOCKET_EVENTS.LEAVE_RUN, (runId: string) => {
      if (typeof runId === "string" && runId.length > 0) {
        socket.leave(`run:${runId}`);
      }
    });
  });

  return io;
}

export function emitRunEvent(runId: string, event: string, payload: unknown): void {
  if (!io) return;
  io.to(`run:${runId}`).emit(event, payload);
  io.emit(event, payload); // Also broadcast globally for dashboard list updates
}
