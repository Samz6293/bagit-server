import { Router } from "express";
import { createRequest, getMyRequests } from "../controllers/requests.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /requests, because index.js adds it
const requestsRouter = Router();

// Customer only: Admins and Operators never send a pickup request
requestsRouter.post("/", verifyToken, verifyRole("customer"), createRequest);

// Customer only: their own requests, for My Requests
requestsRouter.get("/mine", verifyToken, verifyRole("customer"), getMyRequests);

export default requestsRouter;
