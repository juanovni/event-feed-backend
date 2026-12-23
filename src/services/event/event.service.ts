import { withCatalogTicketPrice } from "../ticket/ticket-line-amounts";
import { lockActiveSmartPayConnection, SmartPayConnectionUnavailable } from "../smartpay/smartpay-connection";
import prisma from "../../prisma/client";
import { CreateEventInput } from "../../dtos/event/create-event.dto";
import { generateSlug } from "../../utils";
import { percentageCommission, settlementRates } from "../settlement/settlement.service";

export const getEvents = async (authUserId?: string, isFollowing?: boolean) => {
  const events = await prisma.event.findMany({
    where: { publicationStatus: "published", pastEventArchive: false, ...(authUserId ? {} : { eventDate: { gte: new Date() } }) },
    select: {
      id: true,
      user: {
        select: {
          id: true,
          name: true,
          username: true,
          avatar: true,
        },
      },
      title: true,
      description: true,
      mediaType: true,
      mediaUrl: true,
      cost: true,
      currency: true,
      gallery: true,
      location: true,
      city: true,
      venue: true,
      address: true,
      lat: true,
      log: true,
      eventDate: true,
      pastEventArchive: true,
      endDate: true,
      slug: true,
      category: {
        select: {
          id: true,
          name: true,
        },
      },
      EventImage: {
        where: {
          type: 'event',
          ...(authUserId ? {} : { status: 'approved' as const }),
        },
        select: {
          id: true,
          url: true,
        },
      },
      eventTicketTypes: {
        select: {
          id: true,
          name: true,
          price: true,
          publicPriceCents: true,
          quantity: true,
          validUntil: true,
          tableDetails: true,
        }
      },
      //attendees: true,
      userStatus: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });

  // Seguimientos del usuario
  const follows = authUserId ? await prisma.follow.findMany({
    where: { followerId: authUserId },
    select: { followingId: true },
  }) : [];
  const followingIds = new Set(follows.map(f => f.followingId));

  // Intereses del usuario
  const interests = authUserId ? await prisma.eventInterest.findMany({
    where: { userId: authUserId },
    select: { eventId: true },
  }) : [];
  const interestedEventIds = new Set(interests.map(i => i.eventId));

  // Conteo de interesados
  const interestCounts = await prisma.eventInterest.groupBy({
    by: ["eventId"],
    _count: { eventId: true },
  });
  const interestMap = new Map(
    interestCounts.map(i => [i.eventId, i._count.eventId])
  );

  // Eventos pagados
  const paidTickets = authUserId ? await prisma.ticketItem.findMany({
    where: {
      ticket: {
        userId: authUserId,
        isPaid: true,
      },
    },
    select: { eventId: true },
  }) : [];
  const paidEventIds = new Set(paidTickets.map(t => t.eventId));

  // Asistencias a eventos gratuitos
  const attendances = authUserId ? await prisma.eventAttendance.findMany({
    where: { userId: authUserId },
    select: { eventId: true },
  }) : [];
  const attendingEventIds = new Set(attendances.map(a => a.eventId));

  const attendancesCounts = await prisma.eventAttendance.groupBy({
    by: ["eventId"],
    _count: { eventId: true },
  });
  const attendMap = new Map(
    attendancesCounts.map(i => [i.eventId, i._count.eventId])
  );

  // Eventos
  const eventsWithUserData = events.map(event => ({
    ...event,
    eventTicketTypes: event.eventTicketTypes.map(withCatalogTicketPrice),
    mediaUrl: event.EventImage[0]?.url || event.mediaUrl,
    category: event.category,
    isFollowing: followingIds.has(event.user.id),
    isInterested: interestedEventIds.has(event.id),
    interested: interestMap.get(event.id) || 0,
    isAttending: attendingEventIds.has(event.id),
    attendees: attendMap.get(event.id) || 0,
    hasPaid: paidEventIds.has(event.id),
  }));

  // 🔥 Obtener categorías del usuario
  const userCategories = authUserId ? await prisma.user.findUnique({
    where: { id: authUserId },
    select: {
      categories: {
        select: { id: true },
      },
    },
  }) : null;

  const userCategoryIds = userCategories?.categories.map(c => c.id) || [];

  // 🔥 Ranking
  const rankedEvents = eventsWithUserData.map(event => {
    let score = 0;

    // Categoría
    if (event.category && userCategoryIds.includes(event.category.id)) {
      score += 50;
    }

    // Following
    if (event.isFollowing) score += 30;

    // Popularidad
    score += event.interested * 2;
    score += event.attendees * 3;

    // Tiempo
    const now = new Date();
    const eventDate = new Date(event.eventDate);
    const diffDays =
      (eventDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);

    if (diffDays >= 0 && diffDays <= 7) score += 40;
    else if (diffDays <= 30) score += 20;

    // Penalización
    if (event.isAttending || event.hasPaid) score -= 100;

    return {
      ...event,
      category: event.category.name,
      score,
    };
  });

  // 🔥 Orden final
  rankedEvents.sort((a, b) => b.score - a.score);

  // 🔥 Filtro opcional
  if (isFollowing) {
    return rankedEvents.filter(event => event.isFollowing);
  }

  return rankedEvents;

}

export const getEventBySlug = async (slug: string, authUserId?: string) => {
  const event = await prisma.event.findUnique({
    where: { slug, publicationStatus: "published" },
    select: {
      id: true,
      user: {
        select: {
          id: true,
          name: true,
          username: true,
          avatar: true,
        },
      },
      title: true,
      slug: true,
      description: true,
      mediaType: true,
      mediaUrl: true,
      cost: true,
      currency: true,
      gallery: true,
      location: true,
      city: true,
      venue: true,
      address: true,
      lat: true,
      log: true,
      eventDate: true,
      pastEventArchive: true,
      endDate: true,
      category: {
        select: {
          id: true,
          name: true,
        },
      },
      EventImage: {
        where: {
          type: 'event'
        },
        select: {
          id: true,
          url: true,
        },
      },
      eventTicketTypes: {
        select: {
          id: true,
          name: true,
          price: true,
          publicPriceCents: true,
          quantity: true,
          validUntil: true,
          tableDetails: true,
        }
      },
      userStatus: true,
      createdAt: true,
    },
  });

  if (!event) {
    return null;
  }

  const eventId = event.id;

  // Si no hay usuario autenticado, devolver evento básico
  if (!authUserId) {
    return {
      ...event,
      eventTicketTypes: event.eventTicketTypes.map(withCatalogTicketPrice),
      mediaUrl: event.EventImage[0]?.url || event.mediaUrl,
      category: event.category?.name,
      isFollowing: false,
      isInterested: false,
      interested: 0,
      isAttending: false,
      attendees: 0,
      hasPaid: false,
      score: 0
    };
  }

  // Si hay usuario autenticado, incluir información adicional
  const isFollowing = await prisma.follow.findFirst({
    where: {
      followerId: authUserId,
      followingId: event.user.id,
    },
  });

  const isInterested = await prisma.eventInterest.findFirst({
    where: {
      userId: authUserId,
      eventId,
    },
  });

  const interested = await prisma.eventInterest.count({
    where: { eventId },
  });

  const isAttending = await prisma.eventAttendance.findFirst({
    where: {
      userId: authUserId,
      eventId,
    },
  });

  const attendees = await prisma.eventAttendance.count({
    where: { eventId },
  });

  const hasPaid = await prisma.ticketItem.findFirst({
    where: {
      eventId,
      ticket: {
        userId: authUserId,
        isPaid: true,
      },
    },
  });

  return {
    ...event,
    eventTicketTypes: event.eventTicketTypes.map(withCatalogTicketPrice),
    mediaUrl: event.EventImage[0]?.url || event.mediaUrl,
    category: event.category?.name,
    isFollowing: !!isFollowing,
    isInterested: !!isInterested,
    interested,
    isAttending: !!isAttending,
    attendees,
    hasPaid: !!hasPaid,
    score: 0
  };
};

export const getEventById = async (eventId: string, authUserId?: string) => {
  const event = await prisma.event.findUnique({
    where: { id: eventId, publicationStatus: "published" },
    select: {
      id: true,
      user: {
        select: {
          id: true,
          name: true,
          username: true,
          avatar: true,
        },
      },
      title: true,
      slug: true,
      description: true,
      mediaType: true,
      mediaUrl: true,
      cost: true,
      currency: true,
      gallery: true,
      location: true,
      city: true,
      venue: true,
      address: true,
      lat: true,
      log: true,
      eventDate: true,
      pastEventArchive: true,
      endDate: true,
      category: {
        select: {
          id: true,
          name: true,
        },
      },
      EventImage: {
        where: {
          type: 'event'
        },
        select: {
          id: true,
          url: true,
        },
      },
      eventTicketTypes: {
        select: {
          id: true,
          name: true,
          price: true,
          publicPriceCents: true,
          quantity: true,
          validUntil: true,
          tableDetails: true,
        }
      },
      userStatus: true,
      createdAt: true,
    },
  });

  if (!event) {
    return null;
  }

  // Si no hay usuario autenticado, devolver evento básico
  if (!authUserId) {
    return {
      ...event,
      eventTicketTypes: event.eventTicketTypes.map(withCatalogTicketPrice),
      mediaUrl: event.EventImage[0]?.url || event.mediaUrl,
      category: event.category?.name,
      isFollowing: false,
      isInterested: false,
      interested: 0,
      isAttending: false,
      attendees: 0,
      hasPaid: false,
      score: 0
    };
  }

  // Si hay usuario autenticado, incluir información adicional
  const isFollowing = await prisma.follow.findFirst({
    where: {
      followerId: authUserId,
      followingId: event.user.id,
    },
  });

  const isInterested = await prisma.eventInterest.findFirst({
    where: {
      userId: authUserId,
      eventId,
    },
  });

  const interested = await prisma.eventInterest.count({
    where: { eventId },
  });

  const isAttending = await prisma.eventAttendance.findFirst({
    where: {
      userId: authUserId,
      eventId,
    },
  });

  const attendees = await prisma.eventAttendance.count({
    where: { eventId },
  });

  const hasPaid = await prisma.ticketItem.findFirst({
    where: {
      eventId,
      ticket: {
        userId: authUserId,
        isPaid: true,
      },
    },
  });

  return {
    ...event,
    eventTicketTypes: event.eventTicketTypes.map(withCatalogTicketPrice),
    mediaUrl: event.EventImage[0]?.url || event.mediaUrl,
    category: event.category?.name,
    isFollowing: !!isFollowing,
    isInterested: !!isInterested,
    interested,
    isAttending: !!isAttending,
    attendees,
    hasPaid: !!hasPaid,
    score: 0
  };
};

export const getEventsByUserId = async (userId: string, authUserId?: string) => {
  const events = await prisma.event.findMany({
    where: { userId, publicationStatus: "published", pastEventArchive: false },
    select: {
      id: true,
      user: {
        select: {
          id: true,
          name: true,
          username: true,
          avatar: true,
        },
      },
      title: true,
      description: true,
      mediaType: true,
      mediaUrl: true,
      cost: true,
      currency: true,
      gallery: true,
      location: true,
      city: true,
      venue: true,
      address: true,
      lat: true,
      log: true,
      eventDate: true,
      pastEventArchive: true,
      endDate: true,
      category: {
        select: {
          id: true,
          name: true,
        },
      },
      EventImage: {
        where: {
          type: 'event'
        },
        select: {
          id: true,
          url: true,
        },
      },
      eventTicketTypes: {
        select: {
          id: true,
          name: true,
          price: true,
          publicPriceCents: true,
          quantity: true,
          validUntil: true,
          tableDetails: true,
        }
      },
      userStatus: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });

  // Si no hay usuario autenticado, devolver eventos básicos
  if (!authUserId) {
    return events.map(event => ({
      ...event,
      eventTicketTypes: event.eventTicketTypes.map(withCatalogTicketPrice),
      mediaUrl: event.EventImage[0]?.url || event.mediaUrl,
      category: event.category?.name,
    }));
  }

  // Si hay usuario autenticado, incluir información adicional
  const eventIds = events.map(e => e.id);

  const follows = await prisma.follow.findMany({
    where: {
      followerId: authUserId,
      followingId: userId,
    },
    select: { followingId: true },
  });
  const isFollowing = follows.length > 0;

  const interests = await prisma.eventInterest.findMany({
    where: {
      userId: authUserId,
      eventId: { in: eventIds },
    },
    select: { eventId: true },
  });
  const interestedSet = new Set(interests.map(i => i.eventId));

  const interestCounts = await prisma.eventInterest.groupBy({
    by: ["eventId"],
    _count: { eventId: true },
    where: { eventId: { in: eventIds } }
  });
  const interestMap = new Map(
    interestCounts.map(i => [i.eventId, i._count.eventId])
  );

  const attendances = await prisma.eventAttendance.findMany({
    where: {
      userId: authUserId,
      eventId: { in: eventIds },
    },
    select: { eventId: true },
  });
  const attendingSet = new Set(attendances.map(a => a.eventId));

  const attendanceCounts = await prisma.eventAttendance.groupBy({
    by: ["eventId"],
    _count: { eventId: true },
    where: { eventId: { in: eventIds } }
  });
  const attendMap = new Map(
    attendanceCounts.map(i => [i.eventId, i._count.eventId])
  );

  const paidTickets = await prisma.ticketItem.findMany({
    where: {
      eventId: { in: eventIds },
      ticket: {
        userId: authUserId,
        isPaid: true,
      },
    },
    select: { eventId: true },
  });
  const paidSet = new Set(paidTickets.map(t => t.eventId));

  return events.map(event => ({
    ...event,
    eventTicketTypes: event.eventTicketTypes.map(withCatalogTicketPrice),
    mediaUrl: event.EventImage[0]?.url || event.mediaUrl,
    category: event.category?.name,
    isFollowing,
    isInterested: interestedSet.has(event.id),
    interested: interestMap.get(event.id) || 0,
    isAttending: attendingSet.has(event.id),
    attendees: attendMap.get(event.id) || 0,
    hasPaid: paidSet.has(event.id),
  }));
};

export const getConfirmedFriends = async (userId: string, eventId: string) => {
  try {
    const confirmedFriends = await prisma.user.findMany({
      where: {
        // los que sigues
        followers: {
          some: {
            followerId: userId,
          },
        },
        // que asistieron al evento
        EventAttendance: {
          some: {
            eventId,
          },
        },
      },
      select: {
        id: true,
        name: true,
        avatar: true,
      },
    });

    return confirmedFriends;
  } catch (error) {
    console.error("Error en getConfirmedFriendsService:", error);
    throw new Error("Error al obtener amigos confirmados");
  }
};

export const uploadEventImage = async (
  userId: string,
  eventId: string,
  imageUrl: string
) => {
  const newImage = await prisma.eventImage.create({
    data: {
      url: imageUrl,
      status: "approved", // para simplificar, lo dejamos aprobado directo. En producción, debería ser pending y un admin lo aprueba después
      type: "gallery",
      eventId,
      userId
    },
    select: {
      id: true,
      url: true,
      type: true,
      status: true,
      eventId: true,
    },
  });

  return newImage;
};

export const getEventImages = async (eventId: string) => {

  try {
    // Validar si el evento existe
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true },
    });

    if (!event) {
      throw new Error("El evento no existe");
    }

    const images = await prisma.eventImage.findMany({
      where: {
        eventId,
        status: "approved", // solo imágenes aprobadas
        type: "gallery",
      },
      select: {
        id: true,
        url: true,
        user: {
          select: {
            id: true,
            name: true,
            avatar: true,
          },
        },
        createdAt: true,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return images;
  } catch (error) {
    console.error("Error en getEventImagesService", error);
    throw new Error("No se pudieron obtener las imágenes del evento");
  }
};

export const createEvent = async (
  userId: string,
  data: CreateEventInput,
  revision?: { id: string; updatedAt: Date },
  uploadedUrl?: string,
) => {
  const {
    title,
    description,
    mediaType,
    mediaUrl,
    cost,
    currency,
    gallery,
    city,
    venue,
    address,
    lat,
    log,
    eventDate,
    endDate,
    attendees,
    userStatus,
    categoryId,
    eventTicketTypes = []
  } = data;

  const rates = await settlementRates();
  const eventData = {
    title, description, mediaType, mediaUrl, cost: +cost, currency, gallery,
    location: [venue, city, address].filter(Boolean).join(", "),
    city, venue, address: address || null, lat: lat ?? null, log: log ?? null,
    eventDate, endDate, attendees: +attendees, userStatus, categoryId,
    publicationStatus: "in_review" as const,
    smartPayConnectionId: data.smartPayConnectionId,
    submittedCommissionValue: data.submittedCommissionValue === percentageCommission(rates.commissionRate).value
      && data.submittedCommissionTaxValue === percentageCommission(rates.commissionTaxRate).value
      ? data.submittedCommissionValue : null,
    platformCommissionType: null,
    platformCommissionValue: null,
    platformCommissionTaxRate: rates.commissionTaxRate,
    reviewNote: null,
    reviewedBy: null,
    reviewedAt: null,
  };
  const tickets = eventTicketTypes.map(ticket => ({
    name: ticket.name, price: ticket.price, quantity: ticket.quantity, validUntil: ticket.validUntil ?? null,
    tableDetails: ticket.tableDetails,
  }));
  const image = uploadedUrl
    ? { url: uploadedUrl, userId, type: "event" as const, status: "approved" as const }
    : undefined;
  const slug = revision ? undefined : await generateUniqueSlug(title);
  return prisma.$transaction(async tx => {
    if (data.smartPayConnectionId && !await lockActiveSmartPayConnection(tx, userId, data.smartPayConnectionId)) {
      throw new SmartPayConnectionUnavailable();
    }
    if (!revision) {
      return tx.event.create({
        data: {
          ...eventData,
          slug: slug!,
          userId,
          eventTicketTypes: { create: tickets },
          EventImage: image ? { create: image } : undefined,
        },
        include: { eventTicketTypes: true },
      });
    }
    const updated = await tx.event.updateMany({
      where: { id: revision.id, userId, updatedAt: revision.updatedAt, publicationStatus: "changes_requested" },
      data: eventData,
    });
    if (updated.count !== 1) return null;
    return tx.event.update({
      where: { id: revision.id },
      data: {
        eventTicketTypes: { deleteMany: {}, create: tickets },
        EventImage: image ? { deleteMany: { type: "event" }, create: image } : undefined,
      },
      include: { eventTicketTypes: true },
    });
  });
};

export const generateUniqueSlug = async (title: string) => {
  let slug = generateSlug(title);
  let exists = await prisma.event.findUnique({ where: { slug } });

  let counter = 1;

  while (exists) {
    slug = `${generateSlug(title)}-${counter}`;
    exists = await prisma.event.findUnique({ where: { slug } });
    counter++;
  }

  return slug;
};
