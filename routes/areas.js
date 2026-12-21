import { Router } from "express";
import { addArea, deleteArea, getActiveAreas, getAllAreas, updateArea } from "../controllers/areas.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /areas, because index.js adds it
const areasRouter = Router();

// GET /areas: anyone
areasRouter.get("/", getActiveAreas);

// Admin only: verifyToken checks the login, then verifyRole checks it is an Admin
areasRouter.get("/all", verifyToken, verifyRole("admin"), getAllAreas);
areasRouter.post("/", verifyToken, verifyRole("admin"), addArea);
areasRouter.patch("/:id", verifyToken, verifyRole("admin"), updateArea);
areasRouter.delete("/:id", verifyToken, verifyRole("admin"), deleteArea);

export default areasRouter;
