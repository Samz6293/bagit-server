import { db } from "../database/connect.js";

// name, description, examples, image, pricePerKg, isActive
// optional: becomes, impact
export const categoriesCollection = db.collection("categories");
