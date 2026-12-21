import { ObjectId } from "mongodb";
import { areasCollection } from "../models/area.js";
import { requestsCollection } from "../models/request.js";

// compares names without caring about capitals, so "harbor" and "Harbor" count as the same area
const ignoreCase = { locale: "en", strength: 2 };

// checks what the Admin's form sent and keeps only the four fields an area has
// returns { area } when it is fine, or { message } saying what to fix
function readArea(body) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const city = typeof body.city === "string" ? body.city.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";

    if (!name) return { message: "Please give the area a name" };
    if (!city) return { message: "Please add the city or district" };
    if (!description) return { message: "Please add a short description" };
    if (typeof body.isActive !== "boolean") return { message: "Please choose Active or Inactive" };

    return { area: { name, city, description, isActive: body.isActive } };
}

// active areas only: anyone can call this, so Request Pickup can list them
export async function getActiveAreas(req, res) {
    const areas = await areasCollection.find({ isActive: true }).sort({ name: 1 }).toArray();
    res.send(areas);
}

// every area, with how many requests used it and how much was collected there: Admin only
export async function getAllAreas(req, res) {
    const areas = await areasCollection.find().sort({ name: 1 }).toArray();
    // only the two fields we add up, not whole requests
    const requests = await requestsCollection.find({}, { projection: { areaId: 1, totalWeight: 1 } }).toArray();

    const areasWithCounts = areas.map((area) => {
        const used = requests.filter((request) => request.areaId === area._id.toString());
        const collectedKg = used.reduce((sum, request) => sum + (request.totalWeight ?? 0), 0);
        return { ...area, requestCount: used.length, collectedKg };
    });

    res.send(areasWithCounts);
}

// Add an area
export async function addArea(req, res) {
    const { area, message } = readArea(req.body);
    if (message) return res.status(400).send({ message });

    // two areas with one name would look the same to customers
    const taken = await areasCollection.findOne({ name: area.name }, { collation: ignoreCase });
    if (taken) return res.status(409).send({ message: `We already have an area called ${taken.name}` });

    const result = await areasCollection.insertOne(area);
    res.status(201).send({ ...area, _id: result.insertedId });
}

// Edit an area
export async function updateArea(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This area no longer exists" });

    const { area, message } = readArea(req.body);
    if (message) return res.status(400).send({ message });

    // the same name is fine when it is this area's own
    const taken = await areasCollection.findOne({ name: area.name, _id: { $ne: new ObjectId(id) } }, { collation: ignoreCase });
    if (taken) return res.status(409).send({ message: `We already have an area called ${taken.name}` });

    const result = await areasCollection.updateOne({ _id: new ObjectId(id) }, { $set: area });
    if (result.matchedCount === 0) return res.status(404).send({ message: "This area no longer exists" });

    res.send({ ...area, _id: id });
}

// Delete an area: only one nobody has used, so old requests keep their area
export async function deleteArea(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This area no longer exists" });

    const used = await requestsCollection.countDocuments({ areaId: id });
    if (used > 0) return res.status(409).send({ message: "Requests use this area, so it can’t be deleted. Set it to Inactive instead." });

    const result = await areasCollection.deleteOne({ _id: new ObjectId(id) });
    if (result.deletedCount === 0) return res.status(404).send({ message: "This area no longer exists" });

    res.send(result);
}
