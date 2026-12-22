import { Router } from "express";
import { deleteOperator, getOperators, setOperatorActive, updateOperator } from "../controllers/operators.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { verifyToken } from "../middleware/verifyToken.js";

// every path here starts with /operators, because index.js adds it
// adding an operator isn't here: it makes a login, so the client's Better Auth does it (app/api/operators)
const operatorsRouter = Router();

// Admin only: verifyToken checks the login, then verifyRole checks it is an Admin
operatorsRouter.get("/", verifyToken, verifyRole("admin"), getOperators);
operatorsRouter.patch("/:id", verifyToken, verifyRole("admin"), updateOperator);
operatorsRouter.patch("/:id/active", verifyToken, verifyRole("admin"), setOperatorActive);
operatorsRouter.delete("/:id", verifyToken, verifyRole("admin"), deleteOperator);

export default operatorsRouter;
