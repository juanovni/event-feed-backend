import { z } from "zod";

export const MediaTypeEnum = z.enum(["image", "video"]);
export const UserStatusEnum = z.enum(["attending", "interested", "none"]); // Ajusta según tus valores reales

export const EventTicketTypeDto = z.object({
  name: z.string().min(1, "El nombre del ticket es obligatorio"),
  price: z.coerce.number().min(0),
  quantity: z.coerce.number().int().min(1),
  validUntil: z.coerce.date().nullable().optional(),
  tableDetails: z.object({
    capacity: z.number().int().positive(),
    location: z.string().trim().min(1).max(120).nullable(),
  }).optional(),
});

const optionalCoordinate = (min: number, max: number) =>
  z.preprocess(value => value === "" || value == null ? undefined : value,
    z.coerce.number().min(min).max(max).optional());

export const CreateEventDto = z.object({
  title: z.string().min(1, "El título es obligatorio"),
  description: z.string().trim().default(""),
  mediaType: MediaTypeEnum,
  mediaUrl: z.string().url("Debe ser una URL válida"),
  cost: z.coerce
    .number()
    .min(0)
    .transform(val => Number(val.toFixed(2))),
  currency: z.string().default("USA"),
  gallery: z.array(z.string().url()).default([]),
  city: z.string().trim().min(1, "La ciudad es obligatoria").max(120),
  venue: z.string().trim().min(1, "El lugar del evento es obligatorio").max(200),
  address: z.string().trim().max(300).optional(),
  lat: optionalCoordinate(-90, 90),
  log: optionalCoordinate(-180, 180),
  eventDate: z.coerce.date(), // convierte string -> Date automáticamente
  endDate: z.coerce.date(),
  attendees: z.string(),
  userStatus: UserStatusEnum.default("none"),
  categoryId: z.string().uuid(),
  smartPayConnectionId: z.union([z.string().uuid(), z.literal("").transform(() => null), z.null()]).optional(),
  submittedCommissionValue: z.coerce.number().int().min(0).max(1_000_000).optional(),
  submittedCommissionTaxValue: z.coerce.number().int().min(0).max(1_000_000).optional(),
  eventTicketTypes: z
    .array(EventTicketTypeDto)
  //.min(1, "Debe agregar al menos un tipo de ticket"),
});

export type CreateEventInput = z.infer<typeof CreateEventDto>;