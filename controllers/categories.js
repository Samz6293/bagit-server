import { ObjectId } from "mongodb";
import { categoriesCollection } from "../models/category.js";
import { requestsCollection } from "../models/request.js";

// compares names without caring about capitals, so "plastic" and "Plastic" count as the same category
const ignoreCase = { locale: "en", strength: 2 };

// where Change Picture puts pictures, and where the seeded pictures live until the Admin replaces them
const imgbbAddress = "https://i.ibb.co/";
const seededAddress = "/categories/";

const readText = (value) => typeof value === "string" ? value.trim() : "";

// checks what the Admin's form sent and keeps only the fields a category has
// returns { category } when it is fine, or { message } saying what to fix
function readCategory(body) {
    const name = readText(body.name);
    const description = readText(body.description);
    const image = readText(body.image);
    const becomes = readText(body.becomes);
    const impact = readText(body.impact);
    // what we take: a list of short names, empty ones dropped
    const examples = Array.isArray(body.examples) ? body.examples.map(readText).filter(Boolean) : [];
    const pricePerKg = body.pricePerKg;

    if (!name) return { message: "Please give the category a name" };
    if (typeof pricePerKg !== "number" || !(pricePerKg > 0) || pricePerKg > 100) return { message: "Please set a price per kg between $0.01 and $100" };
    if (!image.startsWith(imgbbAddress) && !image.startsWith(seededAddress)) return { message: "Please add a picture" };
    if (!description) return { message: "Please add a description" };
    if (examples.length === 0) return { message: "Please list at least one thing we take" };
    if (typeof body.isActive !== "boolean") return { message: "Please choose Active or Inactive" };

    // money to the cent, so 0.505 can't sneak in
    const category = { name, description, examples, image, pricePerKg: Math.round(pricePerKg * 100) / 100, isActive: body.isActive };
    // optional: a category without both is left out of "Why recycling matters", so empty ones aren't saved
    if (becomes) category.becomes = becomes;
    if (impact) category.impact = impact;
    return { category };
}

// active categories only: anyone can call this, so inactive ones never leave the server here
export async function getActiveCategories(req, res) {
    const categories = await categoriesCollection.find({ isActive: true }).toArray();
    res.send(categories);
}

// every category, with how many requests picked it: Admin only
export async function getAllCategories(req, res) {
    const categories = await categoriesCollection.find().sort({ name: 1 }).toArray();

    // aggregate runs steps inside MongoDB, one after the other, and only sends back the result:
    // $unwind makes one document per item of each request, then $group counts them per category
    const counts = await requestsCollection.aggregate([
        { $unwind: "$items" },
        { $group: { _id: "$items.categoryId", requestCount: { $sum: 1 } } },
    ]).toArray();

    const categoriesWithCounts = categories.map((category) => ({
        ...category,
        requestCount: counts.find((count) => count._id === category._id.toString())?.requestCount ?? 0,
    }));

    res.send(categoriesWithCounts);
}

// Add a category
export async function addCategory(req, res) {
    const { category, message } = readCategory(req.body);
    if (message) return res.status(400).send({ message });

    // two categories with one name would look the same to customers
    const taken = await categoriesCollection.findOne({ name: category.name }, { collation: ignoreCase });
    if (taken) return res.status(409).send({ message: `We already have a category called ${taken.name}` });

    const result = await categoriesCollection.insertOne(category);
    res.status(201).send({ ...category, _id: result.insertedId });
}

// Edit a category; old requests keep the name and price they were sent with, so a new price only counts from now
export async function updateCategory(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This category no longer exists" });

    const { category, message } = readCategory(req.body);
    if (message) return res.status(400).send({ message });

    const taken = await categoriesCollection.findOne({ name: category.name, _id: { $ne: new ObjectId(id) } }, { collation: ignoreCase });
    if (taken) return res.status(409).send({ message: `We already have a category called ${taken.name}` });

    // $unset takes away becomes and impact when the Admin emptied them; $set can't remove a field
    const unset = {};
    if (!category.becomes) unset.becomes = "";
    if (!category.impact) unset.impact = "";
    const update = Object.keys(unset).length > 0 ? { $set: category, $unset: unset } : { $set: category };

    const result = await categoriesCollection.updateOne({ _id: new ObjectId(id) }, update);
    if (result.matchedCount === 0) return res.status(404).send({ message: "This category no longer exists" });

    res.send({ ...category, _id: id });
}

// Delete a category: only one no request has used, so old requests keep a real category
export async function deleteCategory(req, res) {
    const id = req.params.id;
    if (!ObjectId.isValid(id)) return res.status(404).send({ message: "This category no longer exists" });

    const used = await requestsCollection.countDocuments({ "items.categoryId": id });
    if (used > 0) return res.status(409).send({ message: "Requests use this category, so it can’t be deleted. Turn it off instead." });

    const result = await categoriesCollection.deleteOne({ _id: new ObjectId(id) });
    if (result.deletedCount === 0) return res.status(404).send({ message: "This category no longer exists" });

    res.send(result);
}
