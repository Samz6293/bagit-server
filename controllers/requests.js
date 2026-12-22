import { ObjectId } from "mongodb";
import { areasCollection } from "../models/area.js";
import { categoriesCollection } from "../models/category.js";
import { adminIds, notify } from "../models/notification.js";
import { countersCollection, requestsCollection, timeSlots } from "../models/request.js";
import { settlePendingPayment } from "./payments.js";
import { usersCollection } from "../models/user.js";

// where imgbb keeps uploaded photos; our upload route on the client puts them there
const imgbbAddress = "https://i.ibb.co/";

// how far ahead a pickup can be booked
const daysAhead = 14;

// "2026-12-22" for a date, the format a date input sends
const toDateText = (date) => date.toISOString().slice(0, 10);

// money to the cent: 0.1 + 0.2 is 0.30000000000000004 in JavaScript
const toCents = (amount) => Math.round(amount * 100) / 100;

const readText = (value) => typeof value === "string" ? value.trim() : "";

// checks each waste line the form sent: { categoryId, estimatedWeight, description, image }
// returns { items } when every line is fine, or { message } saying what to fix
function readItems(body) {
    if (!Array.isArray(body.items) || body.items.length === 0) return { message: "Please pick at least one kind of waste" };

    const items = [];
    for (const item of body.items) {
        const categoryId = readText(item?.categoryId);
        const estimatedWeight = item?.estimatedWeight;
        const description = readText(item?.description);
        const image = readText(item?.image);

        if (!ObjectId.isValid(categoryId)) return { message: "One of those kinds of waste doesn't exist" };
        if (items.some((saved) => saved.categoryId === categoryId)) return { message: "Each kind of waste can only be picked once" };
        if (typeof estimatedWeight !== "number" || !(estimatedWeight > 0)) return { message: "Please guess the weight of each kind, in kg" };
        if (estimatedWeight > 500) return { message: "For more than 500 kg of one kind, please call us" };
        if (image && !image.startsWith(imgbbAddress)) return { message: "Please add photos with Add a photo" };

        items.push({ categoryId, estimatedWeight, description, image });
    }

    return { items };
}

// checks where and when: { address, areaId, pickupDate, timeSlot, instructions }
function readPickup(body) {
    const address = readText(body.address);
    const areaId = readText(body.areaId);
    const pickupDate = readText(body.pickupDate);
    const timeSlot = readText(body.timeSlot);
    const instructions = readText(body.instructions);

    if (!address) return { message: "Please add the pickup address" };
    if (!ObjectId.isValid(areaId)) return { message: "Please choose your area" };

    // one day of slack at each end: the server's clock is UTC, and for a customer ahead of UTC (Bangladesh is +6)
    // their "tomorrow" can still be today here, and their 14th day our 15th
    const today = new Date();
    const lastDay = new Date();
    lastDay.setUTCDate(today.getUTCDate() + daysAhead + 1);
    // a made-up date like "2026-02-31" becomes another day, so the text changes
    const isRealDate = /^\d{4}-\d{2}-\d{2}$/.test(pickupDate) && toDateText(new Date(pickupDate)) === pickupDate;
    if (!isRealDate || pickupDate < toDateText(today) || pickupDate > toDateText(lastDay)) {
        return { message: `Please choose a pickup date in the next ${daysAhead} days` };
    }

    if (!timeSlots.includes(timeSlot)) return { message: "Please choose a pickup time" };

    return { pickup: { address, areaId, pickupDate, timeSlot, instructions } };
}

// Send a pickup request: the customer says what and when, the server works out the rest
export async function createRequest(req, res) {
    const { items, message: itemsMessage } = readItems(req.body);
    if (itemsMessage) return res.status(400).send({ message: itemsMessage });

    const { pickup, message: pickupMessage } = readPickup(req.body);
    if (pickupMessage) return res.status(400).send({ message: pickupMessage });

    // prices come from the database, never from the form, so nobody can send their own
    const categoryIds = items.map((item) => new ObjectId(item.categoryId));
    const categories = await categoriesCollection.find({ _id: { $in: categoryIds }, isActive: true }).toArray();
    if (categories.length !== items.length) return res.status(400).send({ message: "We no longer take one of those kinds of waste. Please pick again." });

    const area = await areasCollection.findOne({ _id: new ObjectId(pickup.areaId), isActive: true });
    if (!area) return res.status(400).send({ message: "We don't collect in that area any more. Please choose another." });

    // the token only carries the id and role, so the rest comes from Better Auth's users
    const user = await usersCollection.findOne({ _id: new ObjectId(req.user.id) });
    if (!user) return res.status(401).send({ message: "Please log in again" });

    // each line keeps the name and price it had today, so a later price change doesn't change this request
    const pricedItems = items.map((item) => {
        const category = categories.find((category) => category._id.toString() === item.categoryId);
        return { ...item, name: category.name, pricePerKg: category.pricePerKg };
    });
    const estimatedFee = toCents(pricedItems.reduce((sum, item) => sum + item.estimatedWeight * item.pricePerKg, 0));

    // adds 1 to the counter and gives it back in one step, so two requests at once never get the same number
    // upsert: makes the counter the first time; returnDocument "after": the count after adding
    const counter = await countersCollection.findOneAndUpdate(
        { _id: "requests" },
        { $inc: { count: 1 } },
        { upsert: true, returnDocument: "after" },
    );

    const now = new Date();
    const request = {
        requestNumber: `BG-${1000 + counter.count}`,
        customer: { id: req.user.id, name: user.name, email: user.email, phone: user.phone ?? "" },
        items: pricedItems,
        estimatedFee,
        ...pickup,
        areaName: area.name,
        status: "REQUESTED",
        paymentStatus: "UNPAID",
        // every status change is added here, for the timeline on the request's page
        history: [{ status: "REQUESTED", at: now }],
        createdAt: now,
    };

    const result = await requestsCollection.insertOne(request);
    await notify(await adminIds(), `${request.requestNumber} is a new request from ${user.name}`, "/admin/requests");
    res.status(201).send({ ...request, _id: result.insertedId });
}

// The logged-in customer's own requests, newest first, for My Requests
export async function getMyRequests(req, res) {
    // the id comes from the token, never from the URL, so nobody can ask for someone else's
    const requests = await requestsCollection
        .find({ "customer.id": req.user.id })
        // only what the list shows: 1 means "send this field"
        .project({ requestNumber: 1, "items.name": 1, "items.estimatedWeight": 1, totalWeight: 1, status: 1, createdAt: 1 })
        .sort({ createdAt: -1 })
        .toArray();

    res.send(requests);
}

// One of the logged-in customer's requests, with everything, for its Request Details page
export async function getMyRequest(req, res) {
    const id = req.params.id;
    // new ObjectId() throws on a made-up id, so check first and give it the same answer as a missing request
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "We can't find that request" });

    // both in one query: someone else's request gets the same 404 as a missing one, so nobody learns it exists
    const filter = { _id: new ObjectId(id), "customer.id": req.user.id };
    let request = await requestsCollection.findOne(filter);
    if (!request) return res.status(404).send({ message: "We can't find that request" });

    // a payment left open: ask Stripe how it went first, so the page shows Paid (or Unpaid again) instead of Pending
    if (request.paymentStatus === "PENDING") {
        await settlePendingPayment(id);
        request = await requestsCollection.findOne(filter);
    }

    res.send(request);
}

// the statuses a customer can still cancel from: after collection, the waste is already on the truck
const cancellableStatuses = ["REQUESTED", "APPROVED", "SCHEDULED"];

// Cancel a request before it is collected: a customer only their own, the Admin any
export async function cancelRequest(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "We can't find that request" });

    // a customer's filter also needs their id, so they can't cancel someone else's; the Admin's doesn't
    const whose = req.user.role === "customer" ? { "customer.id": req.user.id } : {};

    // the status check is part of the filter, so checking and changing happen in one step:
    // if an Operator collects it at the same moment, this finds nothing instead of cancelling collected waste
    // $in: the status is any one of the list; $push: adds to the end of history
    const now = new Date();
    const cancelled = await requestsCollection.findOneAndUpdate(
        { _id: new ObjectId(id), ...whose, status: { $in: cancellableStatuses } },
        { $set: { status: "CANCELLED" }, $push: { history: { status: "CANCELLED", at: now } } },
        { returnDocument: "after" },
    );
    if (cancelled) {
        // the Admin cancelling tells the customer; either way the operator, if there was one, loses the job
        const number = cancelled.requestNumber;
        if (req.user.role === "admin") await notify([cancelled.customer.id], `${number} was cancelled`, `/dashboard/requests/${id}`);
        await notify([cancelled.operator?.id], `${number} was cancelled, so it’s no longer your job`, "/operator/requests");
        return res.send(cancelled);
    }

    // nothing changed: either it isn't theirs (or doesn't exist), or it has gone past SCHEDULED
    const request = await requestsCollection.findOne({ _id: new ObjectId(id), ...whose });
    if (!request) return res.status(404).send({ message: "We can't find that request" });

    // 409 Conflict: the request is fine, its status just doesn't allow this any more
    // only CANCELLED and REJECTED end before collection; every other status here comes after it
    const number = request.requestNumber;
    if (request.status === "CANCELLED") return res.status(409).send({ message: `${number} is already cancelled` });
    if (request.status === "REJECTED") return res.status(409).send({ message: `${number} was turned down` });
    res.status(409).send({ message: `We've already collected ${number}` });
}

// Every request from every customer, newest first, for the Admin's list
// the whole request, because the list's popups show everything; the Admin's list filters and sorts in the browser
export async function getAllRequests(req, res) {
    const requests = await requestsCollection.find().sort({ createdAt: -1 }).toArray();
    res.send(requests);
}

// Approve a request and give it to an operator, or give an approved one to another operator
// REQUESTED becomes APPROVED; APPROVED and SCHEDULED keep their status, so a date already set stays
export async function assignOperator(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "We can't find that request" });

    // only an active operator can get jobs; isActive is missing on operators made before it existed
    const operatorId = readText(req.body.operatorId);
    const operator = ObjectId.isValid(operatorId)
        ? await usersCollection.findOne({ _id: new ObjectId(operatorId), role: "operator", isActive: { $ne: false } })
        : null;
    if (!operator) return res.status(400).send({ message: "Please choose an active operator" });

    // the copy the customer sees on Request Details, and the operator's jobs read by operator.id
    const assigned = { id: operatorId, name: operator.name, phone: operator.phone ?? "" };
    const now = new Date();

    // approve: the status check is in the filter, so two Admins approving at once can't both add APPROVED to history
    const approved = await requestsCollection.findOneAndUpdate(
        { _id: new ObjectId(id), status: "REQUESTED" },
        { $set: { status: "APPROVED", operator: assigned }, $push: { history: { status: "APPROVED", at: now } } },
        { returnDocument: "after" },
    );
    if (approved) {
        const number = approved.requestNumber;
        await notify([approved.customer.id], `${number} was approved. ${operator.name} will collect it`, `/dashboard/requests/${id}`);
        await notify([operatorId], `You have a new job: ${number}`, `/operator/requests/${id}`);
        return res.send(approved);
    }

    // reassign: only before collection, so collected waste always keeps the operator who weighed it
    // returnDocument "before": the old operator, so they can be told the job moved
    const before = await requestsCollection.findOneAndUpdate(
        { _id: new ObjectId(id), status: { $in: ["APPROVED", "SCHEDULED"] } },
        { $set: { operator: assigned } },
        { returnDocument: "before" },
    );
    if (before) {
        const number = before.requestNumber;
        if (before.operator?.id !== operatorId) {
            await notify([operatorId], `You have a new job: ${number}`, `/operator/requests/${id}`);
            await notify([before.operator?.id], `${number} moved to another operator`, "/operator/requests");
            await notify([before.customer.id], `${number} has a new operator: ${operator.name}`, `/dashboard/requests/${id}`);
        }
        return res.send({ ...before, operator: assigned });
    }

    const request = await requestsCollection.findOne({ _id: new ObjectId(id) });
    if (!request) return res.status(404).send({ message: "We can't find that request" });
    res.status(409).send({ message: `${request.requestNumber} can’t get another operator any more` });
}

// Turn down a request the Admin hasn't approved yet, with a reason the customer will read
export async function rejectRequest(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "We can't find that request" });

    const rejectReason = readText(req.body.reason);
    if (!rejectReason) return res.status(400).send({ message: "Please tell the customer why" });
    if (rejectReason.length > 500) return res.status(400).send({ message: "Please keep the reason under 500 characters" });

    const now = new Date();
    const rejected = await requestsCollection.findOneAndUpdate(
        { _id: new ObjectId(id), status: "REQUESTED" },
        { $set: { status: "REJECTED", rejectReason }, $push: { history: { status: "REJECTED", at: now } } },
        { returnDocument: "after" },
    );
    if (rejected) {
        await notify([rejected.customer.id], `${rejected.requestNumber} was turned down. See why`, `/dashboard/requests/${id}`);
        return res.send(rejected);
    }

    const request = await requestsCollection.findOne({ _id: new ObjectId(id) });
    if (!request) return res.status(404).send({ message: "We can't find that request" });
    res.status(409).send({ message: `${request.requestNumber} isn’t waiting for review any more` });
}
