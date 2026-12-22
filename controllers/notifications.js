import { ObjectId } from "mongodb";
import { notificationsCollection } from "../models/notification.js";

// how many the bell shows: the newest ones
const shownCount = 20;

// The logged-in person's newest notifications, any role; the id comes from the token, so nobody reads someone else's
export async function getMyNotifications(req, res) {
    const notifications = await notificationsCollection
        .find({ userId: req.user.id })
        .sort({ createdAt: -1 })
        .limit(shownCount)
        .toArray();
    res.send(notifications);
}

// Mark all as read
export async function readAllNotifications(req, res) {
    const result = await notificationsCollection.updateMany({ userId: req.user.id, isRead: false }, { $set: { isRead: true } });
    res.send(result);
}

// Mark one as read, when it is opened
export async function readNotification(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "We can't find that notification" });

    // userId in the filter: only your own
    const result = await notificationsCollection.updateOne({ _id: new ObjectId(id), userId: req.user.id }, { $set: { isRead: true } });
    if (result.matchedCount === 0) return res.status(404).send({ message: "We can't find that notification" });
    res.send(result);
}
