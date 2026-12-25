import { Router } from "express";
import { authenticate } from "../../middlewares/auth";
import { NotificationController } from "../../controllers/notification/notification.controller";

const router = Router();
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); }, authenticate);
router.post("/", NotificationController.create);
router.get("/user/:userId", NotificationController.getByUser);
router.get("/inbox", NotificationController.inbox);
router.patch("/read-all", NotificationController.readAll);
router.patch("/:id/read", NotificationController.markAsRead);
router.delete("/:id", NotificationController.delete);
export default router;
