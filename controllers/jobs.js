import { ObjectId } from "mongodb";
import { centersCollection } from "../models/center.js";
import { notify } from "../models/notification.js";
import { minimumFee, requestsCollection, timeSlots } from "../models/request.js";

// everything here is an Operator's own job: every filter has "operator.id" from the token,
// so someone else's job gets the same 404 as one that doesn't exist

// where imgbb keeps uploaded photos, the same check as Request Pickup's photos
const imgbbAddress = "https://i.ibb.co/";

// the most one kind can weigh; more is almost certainly a typing mistake
const maxKg = 1000;

const readText = (value) => typeof value === "string" ? value.trim() : "";

// "2026-12-22" for a date, the format a date select sends
const toDateText = (date) => date.toISOString().slice(0, 10);

// kg to the gram, so 0.1 + 0.2 doesn't end up as 0.30000000000000004
const toGrams = (kg) => Math.round(kg * 1000) / 1000;

// is it a real day between these many days back and ahead of today? One extra day at each end,
// because the server's clock is UTC and Bangladesh is 6 hours ahead (the same slack as Request Pickup)
function isDayInRange(text, daysBack, daysAhead) {
    // a made-up date like "2026-02-31" becomes another day, so the text changes
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || toDateText(new Date(text)) !== text) return false;
    const first = new Date();
    first.setUTCDate(first.getUTCDate() - daysBack - 1);
    const last = new Date();
    last.setUTCDate(last.getUTCDate() + daysAhead + 1);
    return text >= toDateText(first) && text <= toDateText(last);
}

// "Plastic and Glass", "Plastic, Paper and Glass", for the summary the customer reads
const joinNames = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

// the one request of this operator, or null; a made-up id gets the same answer as a missing one
function ownJob(req) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return null;
    return { _id: new ObjectId(id), "operator.id": req.user.id };
}

// nothing changed: tell apart "not yours or gone" (404) from "it moved on" (409), with a message for the toast
async function sendWhyNot(res, filter, message) {
    const request = await requestsCollection.findOne(filter);
    if (!request) return res.status(404).send({ message: "We can't find that job" });
    res.status(409).send({ message: `${request.requestNumber} ${message}` });
}

// The logged-in operator's jobs, newest first, for My Jobs and Recycling; they filter and sort in the browser
export async function getMyJobs(req, res) {
    const jobs = await requestsCollection.find({ "operator.id": req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(jobs);
}

// One of the operator's jobs, with everything, for its details page
export async function getMyJob(req, res) {
    const filter = ownJob(req);
    const job = filter && await requestsCollection.findOne(filter);
    if (!job) return res.status(404).send({ message: "We can't find that job" });
    res.send(job);
}

// Step 1: set the pickup date and time; APPROVED becomes SCHEDULED
export async function scheduleJob(req, res) {
    const filter = ownJob(req);
    if (!filter) return res.status(404).send({ message: "We can't find that job" });

    const pickupDate = readText(req.body.pickupDate);
    const timeSlot = readText(req.body.timeSlot);
    // today and the 14 days after it, the same window the customer picks from
    if (!isDayInRange(pickupDate, 0, 14)) return res.status(400).send({ message: "Please choose a day in the next 14 days" });
    if (!timeSlots.includes(timeSlot)) return res.status(400).send({ message: "Please choose a pickup time" });

    // the status check is in the filter, so checking and changing are one step: if the Admin cancels it at the same
    // moment, this finds nothing instead of scheduling a cancelled pickup
    const scheduled = await requestsCollection.findOneAndUpdate(
        { ...filter, status: "APPROVED" },
        { $set: { status: "SCHEDULED", pickupDate, timeSlot }, $push: { history: { status: "SCHEDULED", at: new Date() } } },
        { returnDocument: "after" },
    );
    if (!scheduled) return sendWhyNot(res, filter, "doesn’t need a date any more");

    await notify([scheduled.customer.id], `${scheduled.requestNumber} is scheduled. ${scheduled.operator.name} will come then`, `/dashboard/requests/${req.params.id}`);
    res.send(scheduled);
}

// Step 2: the real weight of each kind, the day it was collected, and an optional photo and note
// SCHEDULED becomes COLLECTED; a COLLECTED job can be weighed again until its price is confirmed
export async function weighJob(req, res) {
    const filter = ownJob(req);
    if (!filter) return res.status(404).send({ message: "We can't find that job" });

    const job = await requestsCollection.findOne(filter);
    if (!job) return res.status(404).send({ message: "We can't find that job" });

    // one weight for every kind the customer asked for, and nothing else
    const weights = Array.isArray(req.body.items) ? req.body.items : [];
    const items = [];
    for (const item of job.items) {
        const actualWeight = weights.find((weight) => weight?.categoryId === item.categoryId)?.actualWeight;
        if (typeof actualWeight !== "number" || !(actualWeight > 0)) return res.status(400).send({ message: `Please weigh the ${item.name.toLowerCase()}, in kg` });
        if (actualWeight > maxKg) return res.status(400).send({ message: `${item.name} can’t be more than ${maxKg} kg` });
        items.push({ ...item, actualWeight: toGrams(actualWeight) });
    }

    const collectedDate = readText(req.body.collectedDate);
    // today or one of the 13 days before it: waste is weighed when it's picked up, never ahead
    if (!isDayInRange(collectedDate, 13, 0)) return res.status(400).send({ message: "Please choose the day you collected it" });

    const proofImage = readText(req.body.proofImage);
    if (proofImage && !proofImage.startsWith(imgbbAddress)) return res.status(400).send({ message: "Please add photos with Add a photo" });

    const operatorNote = readText(req.body.operatorNote);
    if (operatorNote.length > 500) return res.status(400).send({ message: "Please keep the note under 500 characters" });

    const totalWeight = toGrams(items.reduce((sum, item) => sum + item.actualWeight, 0));
    const weighed = { items, totalWeight, collectedDate, proofImage, operatorNote };

    // the first weighing adds COLLECTED to history; weighing again only changes the numbers
    // both filters check the status, so a job that moved on meanwhile is never changed
    const collected = await requestsCollection.findOneAndUpdate(
        { ...filter, status: "SCHEDULED" },
        { $set: { ...weighed, status: "COLLECTED" }, $push: { history: { status: "COLLECTED", at: new Date() } } },
        { returnDocument: "after" },
    );
    if (collected) {
        await notify([collected.customer.id], `${collected.requestNumber} is collected. We weighed ${totalWeight} kg`, `/dashboard/requests/${req.params.id}`);
        return res.send(collected);
    }

    const reweighed = await requestsCollection.findOneAndUpdate({ ...filter, status: "COLLECTED" }, { $set: weighed }, { returnDocument: "after" });
    if (reweighed) return res.send(reweighed);

    sendWhyNot(res, filter, "can’t be weighed any more");
}

// Step 3: confirm the price; COLLECTED becomes AWAITING_PAYMENT
// the server works out finalFee here from the saved weights and each kind's saved price, never from the browser
export async function confirmJob(req, res) {
    const filter = ownJob(req);
    if (!filter) return res.status(404).send({ message: "We can't find that job" });

    // an update written as a list is a pipeline: its $set can read the request's own fields ("$items"),
    // so the sum is worked out inside MongoDB in the same step that checks and changes the status
    // $map: each item's actualWeight × pricePerKg; $sum adds them; $round to the cent; $max raises it to minimumFee
    // $concatArrays adds to history, because $push doesn't work inside a pipeline
    const confirmed = await requestsCollection.findOneAndUpdate(
        { ...filter, status: "COLLECTED" },
        [
            {
                $set: {
                    status: "AWAITING_PAYMENT",
                    finalFee: { $max: [{ $round: [{ $sum: { $map: { input: "$items", as: "item", in: { $multiply: ["$$item.actualWeight", "$$item.pricePerKg"] } } } }, 2] }, minimumFee] },
                    history: { $concatArrays: ["$history", [{ status: "AWAITING_PAYMENT", at: new Date() }]] },
                },
            },
        ],
        { returnDocument: "after" },
    );
    if (!confirmed) return sendWhyNot(res, filter, "isn’t waiting for a price any more");

    await notify([confirmed.customer.id], `${confirmed.requestNumber} is ready to pay: $${confirmed.finalFee.toFixed(2)}`, `/dashboard/requests/${req.params.id}`);
    res.send(confirmed);
}

// Step 4, after payment: how each kind was sorted. "Save" keeps what's typed so far; "Mark as Completed" (complete: true)
// needs every kind to add up, then PAID becomes COMPLETED and the summary the customer and Admin read is saved
export async function recycleJob(req, res) {
    const filter = ownJob(req);
    if (!filter) return res.status(404).send({ message: "We can't find that job" });

    const job = await requestsCollection.findOne(filter);
    if (!job) return res.status(404).send({ message: "We can't find that job" });
    if (job.status !== "PAID") return res.status(409).send({ message: `${job.requestNumber} isn’t waiting to be sorted` });

    const centers = await centersCollection.find({ isActive: true }, { projection: { name: 1 } }).toArray();
    const centerNames = centers.map((center) => center.name);
    const isComplete = req.body.complete === true;

    // one line per kind: recycled kg + not recycled kg must be the kg that was weighed
    const lines = Array.isArray(req.body.items) ? req.body.items : [];
    const items = [];
    for (const item of job.items) {
        const line = lines.find((line) => line?.categoryId === item.categoryId) ?? {};
        const recycledWeight = line.recycledWeight;
        const notRecycledWeight = line.notRecycledWeight;
        const centerName = readText(line.centerName);
        const note = readText(line.note);

        if (typeof recycledWeight !== "number" || !(recycledWeight >= 0) || typeof notRecycledWeight !== "number" || !(notRecycledWeight >= 0)) {
            return res.status(400).send({ message: `Please write both weights for the ${item.name.toLowerCase()}, in kg` });
        }
        if (centerName && !centerNames.includes(centerName)) return res.status(400).send({ message: `${centerName} isn’t an active center any more` });
        if (note.length > 300) return res.status(400).send({ message: "Please keep each note under 300 characters" });

        // compared in grams, so 0.1 + 0.2 still adds up to 0.3
        const isAddingUp = toGrams(recycledWeight + notRecycledWeight) === item.actualWeight;
        if (isComplete && !isAddingUp) return res.status(400).send({ message: `The ${item.name.toLowerCase()} doesn’t add up to ${item.actualWeight} kg yet` });
        if (isComplete && notRecycledWeight > 0 && !note) return res.status(400).send({ message: `Please say why some ${item.name.toLowerCase()} wasn’t recycled` });

        // a kind is PROCESSED once its numbers add up, PENDING until then
        const sorting = { recycledWeight: toGrams(recycledWeight), notRecycledWeight: toGrams(notRecycledWeight), centerName, note, status: isAddingUp ? "PROCESSED" : "PENDING" };
        items.push({ ...item, sorting });
    }

    if (!isComplete) {
        const saved = await requestsCollection.findOneAndUpdate({ ...filter, status: "PAID" }, { $set: { items } }, { returnDocument: "after" });
        if (!saved) return sendWhyNot(res, filter, "isn’t waiting to be sorted");
        return res.send(saved);
    }

    // the summary Request Details and the Admin's popup already read: every kind added up, each center once
    const used = [...new Set(items.map((item) => item.sorting.centerName).filter(Boolean))];
    const reasons = items.filter((item) => item.sorting.notRecycledWeight > 0).map((item) => `${item.name}: ${item.sorting.note}`);
    const recycling = {
        recycledWeight: toGrams(items.reduce((sum, item) => sum + item.sorting.recycledWeight, 0)),
        centerName: joinNames(used),
        notRecycledWeight: toGrams(items.reduce((sum, item) => sum + item.sorting.notRecycledWeight, 0)),
        notRecycledReason: reasons.length > 0 ? reasons.join(". ") : "Everything was recycled",
    };

    const completed = await requestsCollection.findOneAndUpdate(
        { ...filter, status: "PAID" },
        { $set: { items, recycling, status: "COMPLETED" }, $push: { history: { status: "COMPLETED", at: new Date() } } },
        { returnDocument: "after" },
    );
    if (!completed) return sendWhyNot(res, filter, "isn’t waiting to be sorted");

    await notify([completed.customer.id], `${completed.requestNumber} is completed. ${recycling.recycledWeight} kg was recycled`, `/dashboard/requests/${req.params.id}`);
    res.send(completed);
}
