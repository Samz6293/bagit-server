import { Router } from "express";
import { chat } from "../controllers/ai.js";

// every path here starts with /ai, because index.js adds it
const aiRouter = Router();

// POST /ai/chat: anyone, logged in or not
aiRouter.post("/chat", chat);

export default aiRouter;
