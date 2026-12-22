import { db } from "../database/connect.js";

// Better Auth's own collections; the client's Better Auth creates the documents
// user: name, email, role, phone, address, image, and isActive for operators (missing means active)
// session: one per login; account: the password or the Google link; both point at the user with userId, an ObjectId
// the Admin's operator routes change and delete operators here; everything else only reads
export const usersCollection = db.collection("user");
export const sessionsCollection = db.collection("session");
export const accountsCollection = db.collection("account");
