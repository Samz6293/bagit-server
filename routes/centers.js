import { Router } from "express";
import { addCenter, deleteCenter, getActiveCenters, getAllCenters, updateCenter } from "../controllers/centers.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /centers, because index.js adds it
const centersRouter = Router();

// Operators pick one when they record the recycling; the Admin can see the same list
centersRouter.get("/", verifyToken, verifyRole("operator", "admin"), getActiveCenters);

// Admin only
centersRouter.get("/all", verifyToken, verifyRole("admin"), getAllCenters);
centersRouter.post("/", verifyToken, verifyRole("admin"), addCenter);
centersRouter.patch("/:id", verifyToken, verifyRole("admin"), updateCenter);
centersRouter.delete("/:id", verifyToken, verifyRole("admin"), deleteCenter);

export default centersRouter;
