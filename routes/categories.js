import { Router } from "express";
import { addCategory, deleteCategory, getActiveCategories, getAllCategories, updateCategory } from "../controllers/categories.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /categories, because index.js adds it
const categoriesRouter = Router();

// GET /categories: anyone, active only
categoriesRouter.get("/", getActiveCategories);

// Admin only: verifyToken checks the login, then verifyRole checks it is an Admin
categoriesRouter.get("/all", verifyToken, verifyRole("admin"), getAllCategories);
categoriesRouter.post("/", verifyToken, verifyRole("admin"), addCategory);
categoriesRouter.patch("/:id", verifyToken, verifyRole("admin"), updateCategory);
categoriesRouter.delete("/:id", verifyToken, verifyRole("admin"), deleteCategory);

export default categoriesRouter;
