import { Router } from "express";
import { getActiveCategories } from "../controllers/categories.js";

// every path here starts with /categories, because index.js adds it
const categoriesRouter = Router();

// GET /categories
categoriesRouter.get("/", getActiveCategories);

export default categoriesRouter;
