
import { Router } from "express";
import multer from "multer";
import { authenticate } from "../../middlewares/auth";
import {
  getUserByIdHandler,
  getUserSuggestions,
  listUsersHandler,
  updateUser
} from "../../controllers/user/user.controller";


const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.get("/", authenticate, listUsersHandler);
router.put("/me", authenticate, upload.single("avatar"), updateUser);
router.get("/suggestions", authenticate, getUserSuggestions);
router.get("/:id", authenticate, getUserByIdHandler);

export default router;
