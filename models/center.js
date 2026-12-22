import { db } from "../database/connect.js";

// name, address, isActive
// requests point at a center by name, in recycling.centerName, set when the Operator records the recycling
export const centersCollection = db.collection("centers");
