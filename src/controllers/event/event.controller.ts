import { SmartPayConnectionUnavailable } from "../../services/smartpay/smartpay-connection";
import { Request, Response } from "express";
import * as eventService from "../../services/event/event.service";
import { CreateEventDto } from "../../dtos/event/create-event.dto";
import { NotificationService } from "../../services/notification/notification.service";
import { v2 as cloudinary } from 'cloudinary';
import prisma from "../../prisma/client";
cloudinary.config(process.env.CLOUDINARY_URL ?? '');

export const getAllEvent = async (req: Request, res: Response) => {
  const userId = req.user?.id;

  const isFollowing = req.query.isFollowing === "true";
  if (isFollowing && userId == null) {
    return res.status(401).json({ message: "Inicia sesión para ver a quién sigues." });
  }

  const events = await eventService.getEvents(userId == null ? undefined : String(userId), isFollowing);
  res.json(events);
};


const createEventWithFileDto = CreateEventDto.partial({ mediaUrl: true });
const invalidOrganizerSession = "Tu sesión ya no es válida. Inicia sesión de nuevo para crear el evento.";

export const createEvent = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Usuario no autenticado" });

    if (typeof req.body.eventTicketTypes === "string") {
      try {
        req.body.eventTicketTypes = JSON.parse(req.body.eventTicketTypes);
      } catch (e) {
        return res.status(400).json({
          message: "eventTicketTypes debe ser un arreglo válido"
        });
      }
    }


    const eventDto = req.file || req.params.reviewEventId ? createEventWithFileDto : CreateEventDto;
    const eventParsed = eventDto.safeParse(req.body);

    if (!eventParsed.success) {
      return res.status(400).json({ message: "Datos inválidos", error: eventParsed.error });
    }

    if ((eventParsed.data.lat === undefined) !== (eventParsed.data.log === undefined)) {
      return res.status(400).json({ message: "Selecciona una ubicación válida del mapa." });
    }

    if (eventParsed.data.eventDate.getTime() <= Date.now()) {
      return res.status(400).json({ message: "La fecha y hora del evento deben ser futuras." });
    }
    if (eventParsed.data.endDate.getTime() <= eventParsed.data.eventDate.getTime()) {
      return res.status(400).json({ message: "La finalización debe ser posterior al inicio del evento." });
    }

    const organizer = await prisma.user.findUnique({
      where: { id: String(userId) },
      select: { id: true, role: true },
    });
    if (!organizer) {
      return res.status(401).json({ message: invalidOrganizerSession });
    }

    if (organizer.role !== "publisher" && organizer.role !== "admin") {
      return res.status(403).json({ message: "Solo un organizador puede enviar eventos a revisión." });
    }

    const { smartPayConnectionId } = eventParsed.data;
    if (smartPayConnectionId && !await prisma.smartPayConnection.findFirst({
      where: { id: smartPayConnectionId, organizerId: organizer.id, status: "ACTIVE" },
      select: { id: true },
    })) {
      return res.status(409).json({ message: "Selecciona una cuenta SmartPay activa de tu organización." });
    }

    const revisionId = req.params.reviewEventId;
    const revision = revisionId ? await prisma.event.findFirst({
      where: { id: revisionId, userId: organizer.id, publicationStatus: "changes_requested" },
      select: { id: true, updatedAt: true, mediaUrl: true },
    }) : null;
    if (revisionId && !revision) {
      return res.status(409).json({ message: "El evento ya no está disponible para corregir." });
    }

    // 📸 Subir archivo a Cloudinary (si existe)
    let uploadedUrl: string | null = null;

    if (req.file) {
      uploadedUrl = await new Promise<string | null>((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
          { folder: "events" },
          (error, result) => {
            if (error) return reject(error);
            resolve(result?.secure_url ?? null);
          }
        );

        uploadStream.end(req.file!.buffer);
      });
    }

    const mediaUrl = uploadedUrl ?? revision?.mediaUrl ?? eventParsed.data.mediaUrl;
    if (!mediaUrl) {
      return res.status(502).json({ message: "La subida no devolvió una URL para el evento" });
    }

    const event = await eventService.createEvent(
      organizer.id, { ...eventParsed.data, mediaUrl }, revision ?? undefined, uploadedUrl ?? undefined,
    );
    if (!event) {
      return res.status(409).json({ message: "El evento cambió mientras se enviaban las correcciones." });
    }
    return res.status(revision ? 200 : 201).json(event);
  } catch (error: any) {
    if (error instanceof SmartPayConnectionUnavailable) {
      return res.status(409).json({ message: "Selecciona una cuenta SmartPay activa de tu organización." });
    }
    if (error?.code === "P2003" && error.meta?.constraint === "Event_userId_fkey") {
      return res.status(401).json({ message: invalidOrganizerSession });
    }
    console.error("Error al crear el evento:", error);
    res.status(400).json({ message: "Error interno del servidor" });
  }
};

export const getConfirmedFriends = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Usuario no autenticado" });

    const { eventId } = req.params;

    const friends = await eventService.getConfirmedFriends(String(userId), eventId);

    return res.status(200).json(friends);
  } catch (error: any) {
    console.error(error);
    return res.status(500).json({ message: "Error al obtener amigos confirmados" });
  }
};

export const uploadEventImageController = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Usuario no autenticado" });

    const { eventId } = req.params;

    const organizerEvent = await prisma.event.findFirst({
      where: {
        id: eventId,
        userId: String(userId),
        publicationStatus: "published",
        user: { role: { in: ["publisher", "admin"] } },
      },
      select: { id: true },
    });
    if (!organizerEvent) {
      return res.status(403).json({ message: "Solo el organizador del evento puede subir fotos." });
    }

    // 1. Subir a Cloudinary
    let imageUrl: string | null = null;
    if (req.file) {
      imageUrl = await new Promise<string | null>((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
          { folder: "gallery" },
          (error, result) => {
            if (error) return reject(error);
            resolve(result?.secure_url ?? null);
          }
        );

        uploadStream.end(req.file!.buffer);
      });
    }

    // 2. Registrar imagen en DB
    if (imageUrl) {
      const image = await eventService.uploadEventImage(String(userId), eventId, imageUrl);

      await NotificationService.create({
        title: "Nuevo evento",
        message: `Solicitud de foto en tu album ${eventId}`,
        userId: String(userId),
        type: "success",
      });

      return res.status(201).json(image);
    }

    return res.status(400).json({ message: "No puedes subir fotos" });


  } catch (error: any) {
    console.error(error);
    return res.status(500).json({ message: "No se pudo subir la foto del evento" });
  }
};

export const getEventImagesController = async (req: Request, res: Response) => {
  try {
    const { eventId } = req.params;

    const images = await eventService.getEventImages(eventId);

    return res.status(200).json(images);
  } catch (err: any) {
    return res.status(400).json({
      message: err.message || "Error al obtener las imágenes del evento",
    });
  }
};

export const getEventBySlugController = async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const userId = req.user?.id;

    const event = await eventService.getEventBySlug(slug, userId ? String(userId) : undefined);

    if (!event) {
      return res.status(404).json({ message: "Evento no encontrado" });
    }

    res.json(event);
  } catch (error: any) {
    console.error("Error al obtener el evento:", error);
    res.status(500).json({ message: "Error al obtener el evento" });
  }
};

export const getEventByIdController = async (req: Request, res: Response) => {
  try {
    const { eventId } = req.params;
    const userId = req.user?.id;

    const event = await eventService.getEventById(eventId, userId ? String(userId) : undefined);

    if (!event) {
      return res.status(404).json({ message: "Evento no encontrado" });
    }

    res.json(event);
  } catch (error: any) {
    console.error("Error al obtener el evento:", error);
    res.status(500).json({ message: "Error al obtener el evento" });
  }
};

export const getEventsByUserIdController = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const authUserId = req.user?.id;

    const events = await eventService.getEventsByUserId(userId, authUserId ? String(authUserId) : undefined);

    res.json(events);
  } catch (error: any) {
    console.error("Error al obtener los eventos del usuario:", error);
    res.status(500).json({ message: "Error al obtener los eventos del usuario" });
  }
};


