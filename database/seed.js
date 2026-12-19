import { categoriesCollection } from "../models/category.js";
import { mongoClient } from "./connect.js";

const categories = [
    {
        name: "Plastic",
        description: "Light packaging and containers from the kitchen and bathroom.",
        examples: ["Drink bottles", "Food tubs", "Shopping bags"],
        image: "/categories/plastic.svg",
        pricePerKg: 0.5,
        becomes: "Melted into pipes, crates and new bottles.",
        impact: "Less ends up in rivers and the sea.",
        isActive: true,
    },
    {
        name: "Paper",
        description: "Anything made of paper or card that’s clean and dry.",
        examples: ["Newspapers", "Delivery boxes", "Old books", "Envelopes"],
        image: "/categories/paper.svg",
        pricePerKg: 0.4,
        becomes: "Pressed into new paper and boxes.",
        impact: "Fewer trees get cut down.",
        isActive: true,
    },
    {
        name: "Glass",
        description: "Empty glass containers. Wrap broken glass before you bag it.",
        examples: ["Jam jars", "Drink bottles", "Sauce bottles"],
        image: "/categories/glass.svg",
        pricePerKg: 0.2,
        becomes: "Melted into new jars, again and again.",
        impact: "Less sand gets dug up.",
        isActive: true,
    },
    {
        name: "Metal",
        description: "Small metal things from around the house.",
        examples: ["Drink cans", "Food tins", "Foil", "Old pots and pans"],
        image: "/categories/metal.svg",
        pricePerKg: 0.9,
        becomes: "Melted into new cans, tools and car parts.",
        impact: "Far less energy than mining new metal.",
        isActive: true,
    },
];

// adds a category only if its name isn't there yet, so running it again never undoes the Admin's edits
for (const category of categories) {
    await categoriesCollection.updateOne({ name: category.name }, { $setOnInsert: category }, { upsert: true });
}

console.log("Categories are ready");
await mongoClient.close();
