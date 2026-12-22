import { db } from "../database/connect.js";
import { usersCollection } from "./user.js";

// userId (a string), text, link (the page it opens), isRead, createdAt
export const notificationsCollection = db.collection("notifications");

// tells each of these people something, with the page to open; empty or missing ids are skipped
// it never stops the action that called it: a failed notification is logged, and the request still changes
export async function notify(userIds, text, link) {
    const ids = userIds.filter(Boolean);
    if (ids.length === 0) return;
    try {
        const now = new Date();
        await notificationsCollection.insertMany(ids.map((userId) => ({ userId, text, link, isRead: false, createdAt: now })));
    }
    catch (error) {
        console.error("A notification didn't save", error);
    }
}

// every Admin's id, for "a new request came in"
export async function adminIds() {
    const admins = await usersCollection.find({ role: "admin" }, { projection: { _id: 1 } }).toArray();
    return admins.map((admin) => admin._id.toString());
}
