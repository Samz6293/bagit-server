import { Router } from "express";
import { cancelCheckout, getMyPayments, getSessionResult, startCheckout } from "../controllers/payments.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /payments, because index.js adds it
// the webhook isn't here: it needs the raw body, so index.js adds it before express.json()
const paymentsRouter = Router();

// Customer only, on their own requests: open Stripe's page, and close it when they come back without paying
paymentsRouter.post("/checkout", verifyToken, verifyRole("customer"), startCheckout);
paymentsRouter.post("/cancel", verifyToken, verifyRole("customer"), cancelCheckout);

// Customer only: their own payments, and how one Stripe page ended, for the result page
paymentsRouter.get("/mine", verifyToken, verifyRole("customer"), getMyPayments);
paymentsRouter.get("/session/:sessionId", verifyToken, verifyRole("customer"), getSessionResult);

export default paymentsRouter;
