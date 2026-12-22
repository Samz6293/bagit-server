import { ObjectId } from "mongodb";
import { requestsCollection } from "../models/request.js";
import { accountsCollection, sessionsCollection, usersCollection } from "../models/user.js";

// where Change Photo puts photos; the client's next.config.ts only shows images from there
const imgbbAddress = "https://i.ibb.co/";

// jobs the operator still has to finish: assigned, but not completed, rejected or cancelled
const openStatuses = ["APPROVED", "SCHEDULED", "COLLECTED", "AWAITING_PAYMENT", "PAID"];

// the same phone check as the client's lib/validate.ts: digits, spaces and + ( ) . -, at least 7 digits
function phoneMessage(phone) {
    if (!phone) return "Please add a phone number, so customers can call";
    if (/[^\d\s+().-]/.test(phone)) return "This isn’t a phone number";
    return phone.replace(/\D/g, "").length < 7 ? "This phone number is too short" : "";
}

// checks the edit form and keeps only what it may change: name, phone and photo, never the email or role
// returns { changes } when it is fine, or { message } saying what to fix
function readOperator(body) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const image = typeof body.image === "string" ? body.image : "";

    if (!name) return { message: "Please add their full name" };
    const message = phoneMessage(phone);
    if (message) return { message };
    if (image && !image.startsWith(imgbbAddress)) return { message: "Add the photo with the photo box" };

    return { changes: image ? { name, phone, image } : { name, phone } };
}

// every operator, with their numbers and the jobs they still have: Admin only
export async function getOperators(req, res) {
    // only what the list shows; never anything Better Auth keeps for logins
    const operators = await usersCollection
        .find({ role: "operator" }, { projection: { name: 1, email: 1, phone: 1, image: 1, isActive: 1 } })
        .sort({ name: 1 })
        .toArray();

    // every request that has an operator, with only the fields we count or show
    const jobs = await requestsCollection
        .find({ "operator.id": { $exists: true } }, { projection: { requestNumber: 1, "customer.name": 1, pickupDate: 1, status: 1, totalWeight: 1, "operator.id": 1 } })
        .sort({ pickupDate: 1 })
        .toArray();

    const operatorsWithJobs = operators.map((operator) => {
        const theirs = jobs.filter((job) => job.operator.id === operator._id.toString());

        return {
            ...operator,
            // operators made before isActive existed have no field, and count as active
            isActive: operator.isActive !== false,
            jobCount: theirs.length,
            completedCount: theirs.filter((job) => job.status === "COMPLETED").length,
            collectedKg: theirs.reduce((sum, job) => sum + (job.totalWeight ?? 0), 0),
            openJobs: theirs
                .filter((job) => openStatuses.includes(job.status))
                .map((job) => ({ _id: job._id, requestNumber: job.requestNumber, customerName: job.customer.name, pickupDate: job.pickupDate, status: job.status })),
        };
    });

    res.send(operatorsWithJobs);
}

// Edit an operator: name, phone, photo
export async function updateOperator(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This operator no longer exists" });

    const { changes, message } = readOperator(req.body);
    if (message) return res.status(400).send({ message });

    // role: "operator" in the filter, so this route can never change a customer or the Admin
    const result = await usersCollection.updateOne({ _id: new ObjectId(id), role: "operator" }, { $set: { ...changes, updatedAt: new Date() } });
    if (result.matchedCount === 0) return res.status(404).send({ message: "This operator no longer exists" });

    // requests keep a copy of the operator's name and phone for the customer, so they get the new ones too
    await requestsCollection.updateMany({ "operator.id": id }, { $set: { "operator.name": changes.name, "operator.phone": changes.phone } });

    res.send({ _id: id, ...changes });
}

// Turn an operator on or off; an operator who is off can't login
export async function setOperatorActive(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This operator no longer exists" });
    if (typeof req.body.isActive !== "boolean") return res.status(400).send({ message: "Please choose on or off" });

    const result = await usersCollection.updateOne({ _id: new ObjectId(id), role: "operator" }, { $set: { isActive: req.body.isActive, updatedAt: new Date() } });
    if (result.matchedCount === 0) return res.status(404).send({ message: "This operator no longer exists" });

    // turning off also logs them out everywhere: deleting their sessions ends every login they have
    if (!req.body.isActive) await sessionsCollection.deleteMany({ userId: new ObjectId(id) });

    res.send({ _id: id, isActive: req.body.isActive });
}

// Delete an operator: only one who never had a job, so old requests keep a real operator
export async function deleteOperator(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This operator no longer exists" });

    const jobCount = await requestsCollection.countDocuments({ "operator.id": id });
    if (jobCount > 0) return res.status(409).send({ message: "This operator has jobs, so they can’t be deleted. Turn them off instead." });

    const result = await usersCollection.deleteOne({ _id: new ObjectId(id), role: "operator" });
    if (result.deletedCount === 0) return res.status(404).send({ message: "This operator no longer exists" });

    // their password and logins go with them
    await accountsCollection.deleteMany({ userId: new ObjectId(id) });
    await sessionsCollection.deleteMany({ userId: new ObjectId(id) });

    res.send(result);
}
