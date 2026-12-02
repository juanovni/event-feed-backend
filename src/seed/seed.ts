import { randomBytes } from "node:crypto";
import bcryptjs from "bcryptjs";

interface SeedUser {
  name: string;
  lastName?: string;
  email: string;
  password: string;
  username: string;
  description?: string;
  avatar: string;
  //isFollowing?: boolean;
  //interests: string[];
  role: 'admin' | 'user' | 'publisher';
  isVerified: boolean;
}

interface SeedEvent {
  title: string;
  description: string;
  mediaUrl: string;
  city: string;
  venue: string;
  eventDate: string;
  endDate: string;
  category: string;
}

export const seedOrganizerEmail = "info@thenextticket.com";

interface SeedData {
  users: SeedUser[];
  categories: string[];
  events: SeedEvent[];
}

export const initialData: SeedData = {
  events: [
    {
      title: "Vibras Beach Fest",
      description: "Edición pasada de Vibras Beach Fest en General Villamil Playas.",
      mediaUrl: "/images/past-events/vibras-beach-fest.jpg",
      city: "General Villamil Playas",
      venue: "Presidente Playas",
      eventDate: "2026-08-01T00:00:00-05:00",
      endDate: "2026-08-02T23:59:59-05:00",
      category: "Fiesta",
    },
    {
      title: "Savage Halloween · J King y Maximan",
      description: "Presentación de J King y Maximan en la edición de Savage Halloween en Guayaquil.",
      mediaUrl: "/images/past-events/savage-halloween.jpg",
      city: "Guayaquil",
      venue: "",
      eventDate: "2025-10-24T00:00:00-05:00",
      endDate: "2025-10-24T23:59:59-05:00",
      category: "Concierto",
    },
    {
      title: "Savage Horror Story · RD Maravilla",
      description: "Presentación de RD Maravilla en Savage Horror Story, en Guayaquil.",
      mediaUrl: "/images/past-events/savage-horror-story.jpg",
      city: "Guayaquil",
      venue: "",
      eventDate: "2024-10-26T00:00:00-05:00",
      endDate: "2024-10-26T23:59:59-05:00",
      category: "Concierto",
    },
    {
      title: "Vibrasween",
      description: "Edición pasada de Vibrasween en Hotel Presidente Premium.",
      mediaUrl: "/images/past-events/vibrasween.jpg",
      city: "General Villamil Playas",
      venue: "Hotel Presidente Premium",
      eventDate: "2026-10-30T20:00:00-05:00",
      endDate: "2026-10-31T00:00:00-05:00",
      category: "Fiesta",
    },
  ],
  users: [
    {
      "name": "Administrador",
      "email": "admin@thenextticket.com",
      "description": "",
      "password": bcryptjs.hashSync(process.env.SEED_PUBLISHER_PASSWORD || randomBytes(24).toString("hex")),
      "username": "Admin",
      "avatar": "https://i.pravatar.cc/150?img=1",
      "role": "admin",
      "isVerified": true
    },
    {
      "name": "TheNextTicket",
      "email": seedOrganizerEmail,
      "description": "",
      "password": bcryptjs.hashSync(process.env.SEED_PUBLISHER_PASSWORD || randomBytes(24).toString("hex")),
      "username": "thenextticket",
      "avatar": "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQLgDYFW5d31ID4p89I1nodW3EbdBVhtcDgkYAxlbK_Dae0d_Mk3wtt0Kiw&s=10",
      "role": "publisher",
      "isVerified": true
    },
    {
      "name": "Camila Torres",
      "email": "camila.torres@gmail.com",
      "description": "",
      "password": bcryptjs.hashSync('123456'),
      "username": "camilatorres",
      "avatar": "https://i.pravatar.cc/150?img=3",
      "role": "user",
      "isVerified": true
    }
  ],
  categories: [
    "Fiesta",
    "Stand-up/Comedy",
    "Concierto",
    "Cultura/Arte",
    "Discoteca",
    "Running/Deporte",
    "Otro"
  ]
}