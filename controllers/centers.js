import { ObjectId } from "mongodb";
import { centersCollection } from "../models/center.js";
import { requestsCollection } from "../models/request.js";

// compares names without caring about capitals, so "city paper mill" and "City Paper Mill" are the same center
const ignoreCase = { locale: "en", strength: 2 };

const readText = (value) => typeof value === "string" ? value.trim() : "";

// checks what the Admin's form sent and keeps only the three fields a center has
function readCenter(body) {
    const name = readText(body.name);
    const address = readText(body.address);

    if (!name) return { message: "Please give the center a name" };
    if (!address) return { message: "Please add the center's address" };
    if (typeof body.isActive !== "boolean") return { message: "Please choose Active or Inactive" };

    return { center: { name, address, isActive: body.isActive } };
}

// active centers only, for the Operator's recycling form: any logged-in Operator or the Admin
export async function getActiveCenters(req, res) {
    const centers = await centersCollection.find({ isActive: true }).sort({ name: 1 }).toArray();
    res.send(centers);
}

// every center, with how much was recycled there: Admin only
export async function getAllCenters(req, res) {
    const centers = await centersCollection.find().sort({ name: 1 }).toArray();

    // inside MongoDB: only requests with recycling, then one total per center name
    const totals = await requestsCollection.aggregate([
        { $match: { "recycling.centerName": { $exists: true } } },
        { $group: { _id: "$recycling.centerName", recycledKg: { $sum: "$recycling.recycledWeight" }, requestCount: { $sum: 1 } } },
    ]).toArray();

    const centersWithTotals = centers.map((center) => {
        const total = totals.find((item) => item._id === center.name);
        return { ...center, recycledKg: total?.recycledKg ?? 0, requestCount: total?.requestCount ?? 0 };
    });

    res.send(centersWithTotals);
}

// Add a center
export async function addCenter(req, res) {
    const { center, message } = readCenter(req.body);
    if (message) return res.status(400).send({ message });

    const taken = await centersCollection.findOne({ name: center.name }, { collation: ignoreCase });
    if (taken) return res.status(409).send({ message: `We already have a center called ${taken.name}` });

    const result = await centersCollection.insertOne(center);
    res.status(201).send({ ...center, _id: result.insertedId });
}

// Edit a center
export async function updateCenter(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This center no longer exists" });

    const { center, message } = readCenter(req.body);
    if (message) return res.status(400).send({ message });

    const taken = await centersCollection.findOne({ name: center.name, _id: { $ne: new ObjectId(id) } }, { collation: ignoreCase });
    if (taken) return res.status(409).send({ message: `We already have a center called ${taken.name}` });

    // returnDocument "before": the old name, so requests that went there can follow the new one
    const before = await centersCollection.findOneAndUpdate({ _id: new ObjectId(id) }, { $set: center }, { returnDocument: "before" });
    if (!before) return res.status(404).send({ message: "This center no longer exists" });

    if (before.name !== center.name) {
        await requestsCollection.updateMany({ "recycling.centerName": before.name }, { $set: { "recycling.centerName": center.name } });
    }

    res.send({ ...center, _id: id });
}

// Delete a center: only one no request went to, so old recycling records keep a real center
export async function deleteCenter(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This center no longer exists" });

    const center = await centersCollection.findOne({ _id: new ObjectId(id) });
    if (!center) return res.status(404).send({ message: "This center no longer exists" });

    const used = await requestsCollection.countDocuments({ "recycling.centerName": center.name });
    if (used > 0) return res.status(409).send({ message: "Recycled waste went to this center, so it can’t be deleted. Set it to Inactive instead." });

    const result = await centersCollection.deleteOne({ _id: new ObjectId(id) });
    res.send(result);
}
