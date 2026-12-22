import { Router } from "express";
import { getMyNotifications, readAllNotifications, readNotification } from "../controllers/notifications.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /notifications, because index.js adds it
// every role has a bell, so only the login is checked; each person only sees their own
const notificationsRouter = Router();

notificationsRouter.get("/", verifyToken, getMyNotifications);
notificationsRouter.patch("/read", verifyToken, readAllNotifications);
notificationsRouter.patch("/:id/read", verifyToken, readNotification);

export default notificationsRouter;
