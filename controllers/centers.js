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

    // inside MongoDB: one document per kind of waste ($unwind), only the finished ones, then one total per center name
    // $addToSet keeps each request id once, so a request with two kinds at one center counts once
    const totals = await requestsCollection.aggregate([
        { $match: { status: "COMPLETED" } },
        { $unwind: "$items" },
        { $match: { "items.sorting.centerName": { $nin: [null, ""] } } },
        { $group: { _id: "$items.sorting.centerName", recycledKg: { $sum: "$items.sorting.recycledWeight" }, requests: { $addToSet: "$_id" } } },
    ]).toArray();

    const centersWithTotals = centers.map((center) => {
        const total = totals.find((item) => item._id === center.name);
        return { ...center, recycledKg: total?.recycledKg ?? 0, requestCount: total?.requests.length ?? 0 };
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
        // $[line] with arrayFilters changes only the kinds that went to this center, inside each request's items
        await requestsCollection.updateMany(
            { "items.sorting.centerName": before.name },
            { $set: { "items.$[line].sorting.centerName": center.name } },
            { arrayFilters: [{ "line.sorting.centerName": before.name }] },
        );
        // the summary text joins every center's name, so it is written again for the requests that used this one
        const changed = await requestsCollection.find({ "items.sorting.centerName": center.name, recycling: { $exists: true } }).toArray();
        for (const request of changed) {
            const names = [...new Set(request.items.map((item) => item.sorting?.centerName).filter(Boolean))];
            const centerName = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
            await requestsCollection.updateOne({ _id: request._id }, { $set: { "recycling.centerName": centerName } });
        }
    }

    res.send({ ...center, _id: id });
}

// Delete a center: only one no request went to, so old recycling records keep a real center
export async function deleteCenter(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This center no longer exists" });

    const center = await centersCollection.findOne({ _id: new ObjectId(id) });
    if (!center) return res.status(404).send({ message: "This center no longer exists" });

    // also counts a kind saved with Save but not completed yet, so an open job never points at a deleted center
    const used = await requestsCollection.countDocuments({ "items.sorting.centerName": center.name });
    if (used > 0) return res.status(409).send({ message: "Recycled waste went to this center, so it can’t be deleted. Set it to Inactive instead." });

    const result = await centersCollection.deleteOne({ _id: new ObjectId(id) });
    res.send(result);
}
