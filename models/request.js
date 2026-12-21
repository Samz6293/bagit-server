import { db } from "../database/connect.js";

// built with Request Pickup; the fields other features already read:
// areaId: the area's _id as a string
// totalWeight: kg the Operator weighed, missing until collection
export const requestsCollection = db.collection("requests");
