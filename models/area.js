import { db } from "../database/connect.js";

// name, city, description, isActive
export const areasCollection = db.collection("areas");
