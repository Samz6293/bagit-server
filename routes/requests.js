import { Router } from "express";
import { assignOperator, cancelRequest, createRequest, getAllRequests, getMyRequest, getMyRequests, rejectRequest } from "../controllers/requests.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /requests, because index.js adds it
const requestsRouter = Router();

// Customer only: Admins and Operators never send a pickup request
requestsRouter.post("/", verifyToken, verifyRole("customer"), createRequest);

// Customer only: their own requests, for My Requests
requestsRouter.get("/mine", verifyToken, verifyRole("customer"), getMyRequests);

// Admin only: every request, for the Admin's Requests page; above "/:id" for the same reason as /mine
requestsRouter.get("/all", verifyToken, verifyRole("admin"), getAllRequests);

// Customer only: one of their own requests, for Request Details
// below /mine on purpose: Express tries routes in order, and "/:id" would also match "mine"
requestsRouter.get("/:id", verifyToken, verifyRole("customer"), getMyRequest);

// cancel while it is REQUESTED, APPROVED or SCHEDULED: a customer their own, the Admin any
requestsRouter.patch("/:id/cancel", verifyToken, verifyRole("customer", "admin"), cancelRequest);

// Admin only: approve and give it to an operator (or another operator), or turn it down
requestsRouter.patch("/:id/assign", verifyToken, verifyRole("admin"), assignOperator);
requestsRouter.patch("/:id/reject", verifyToken, verifyRole("admin"), rejectRequest);

export default requestsRouter;
