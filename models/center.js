import { db } from "../database/connect.js";

// name, address, isActive
// requests point at a center by name, in each kind's items[].sorting.centerName, set when the Operator records the recycling
// recycling.centerName is only the summary text for the customer, so totals, renames and the delete check read the items
export const centersCollection = db.collection("centers");
