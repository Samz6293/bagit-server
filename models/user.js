import { db } from "../database/connect.js";

// Better Auth's own collection: name, email, role, phone, address, image
// we only read it here; Better Auth on the client writes it
export const usersCollection = db.collection("user");
