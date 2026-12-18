import { categoriesCollection } from "../models/category.js";

// active categories only: anyone can call this, so inactive ones never leave the server here
export async function getActiveCategories(req, res) {
    const categories = await categoriesCollection.find({ isActive: true }).toArray();
    res.send(categories);
}
