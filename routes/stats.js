import { Router } from "express";
import { getAdminStats, getCustomerStats, getOperatorStats } from "../controllers/stats.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /stats, because index.js adds it
const statsRouter = Router();

// Admin only: the numbers and charts on the Admin's overview
statsRouter.get("/admin", verifyToken, verifyRole("admin"), getAdminStats);

// Operator only: the numbers and charts on the Operator's overview, from their own jobs
statsRouter.get("/operator", verifyToken, verifyRole("operator"), getOperatorStats);

// Customer only: the numbers on the Customer's overview, from their own requests
statsRouter.get("/customer", verifyToken, verifyRole("customer"), getCustomerStats);

export default statsRouter;
