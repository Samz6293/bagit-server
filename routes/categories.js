import { Router } from "express";
import { getActiveCategories } from "../controllers/categories.js";

const router = Router();

router.get("/", getActiveCategories);

export default router;
