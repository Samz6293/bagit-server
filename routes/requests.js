import { Router } from "express";
import { cancelMyRequest, createRequest, getMyRequest, getMyRequests } from "../controllers/requests.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /requests, because index.js adds it
const requestsRouter = Router();

// Customer only: Admins and Operators never send a pickup request
requestsRouter.post("/", verifyToken, verifyRole("customer"), createRequest);

// Customer only: their own requests, for My Requests
requestsRouter.get("/mine", verifyToken, verifyRole("customer"), getMyRequests);

// Customer only: one of their own requests, for Request Details
// below /mine on purpose: Express tries routes in order, and "/:id" would also match "mine"
requestsRouter.get("/:id", verifyToken, verifyRole("customer"), getMyRequest);

// Customer only: cancel one of their own requests while it is REQUESTED, APPROVED or SCHEDULED
requestsRouter.patch("/:id/cancel", verifyToken, verifyRole("customer"), cancelMyRequest);

export default requestsRouter;
