import express from "express";
import assistantRoutes from "./routes/assistant/assistant.routes";
import cors from "cors";
import "express-async-errors";

import userRoutes from "./routes/user/user.routes";
import eventRoutes from "./routes/event/event.routes";
import eventReviewRoutes from "./routes/event-review/event-review.routes";
import followRoutes from "./routes/follow/follow.routes";
import authRoutes from "./routes/auth/auth.routes";
import notificationRoutes from "./routes/notification/notification.routes";
import categoryRoutes from "./routes/category/category.routes";
import ticketRoutes from "./routes/ticket/ticket.routes";
import paymentRoutes from "./routes/payment/payment.routes";
import supportRoutes from "./routes/support/support.routes";
import whatsappRoutes from "./routes/whatsapp/whatsapp.routes";
import smartPayFeeCollectionRoutes from "./routes/settlement/smartpay-fee-collection.routes";
import settlementRoutes from "./routes/settlement/settlement.routes";
import admissionRoutes from "./routes/admission/admission.routes";
import verificationRoutes from "./routes/verification/verification.routes";
import promoterRoutes from "./routes/promoter/promoter.routes";
import smartPayRoutes, { smartPayEmailRoutes } from "./routes/smartpay/smartpay.routes";
import organizerRoutes from "./routes/organizer/organizer.routes";

/* import { errorHandler } from "./middlewares/errorHandler"; */

const app = express();

// ✅ Configurar CORS dinámicamente
const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:3001",
  "https://event-feed-frontend.vercel.app",
  "https://quebuenplan.vercel.app",
  ...(process.env.ALLOWED_ORIGINS ?? "").split(",").map(origin => origin.trim()),
].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("No permitido por CORS"));
      }
    },
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
    credentials: true,
  })
);


app.use("/api/whatsapp", whatsappRoutes);
app.use("/api/smartpay", smartPayEmailRoutes);
app.use("/api/assistant", assistantRoutes);
app.use(express.json());
app.use("/api/support", supportRoutes);
app.use("/api/smartpay", smartPayRoutes);

app.get("/", (_req, res) => res.json({ ok: true, timestamp: new Date().toISOString() }));

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/events", eventRoutes);
app.use("/api/event-reviews", eventReviewRoutes);
app.use("/api/follow", followRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/tickets", ticketRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/settlements/smartpay-fees", smartPayFeeCollectionRoutes);
app.use("/api/settlements", settlementRoutes);
app.use("/api/admission", admissionRoutes);
app.use("/api/promoters", promoterRoutes);
app.use("/api/admin/organizers", organizerRoutes);
app.use("/api/verification", verificationRoutes);


/* import { Router } from "express";
import { authenticate } from "../middlewares/auth";
const router = Router();
router.get("/profile", authenticate, async (req, res) => {
  res.json({ message: "Ruta protegida", userId: (req as any).userId });
});
 */

/* app.use(errorHandler); */

export default app;
