import { ApiError, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { areasCollection } from "../models/area.js";
import { categoriesCollection } from "../models/category.js";
import { minimumFee, timeSlots } from "../models/request.js";

// the key stays here on the server; the browser only ever talks to POST /ai/chat
// null without a key, so the rest of the server still starts and the chat says it isn't set up
const ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;
const model = "gemini-3.5-flash-lite";

// what the chat may send: the newest messages only, each one short
// the client's lib/api/chat.ts has the same numbers; change both together
const maxMessages = 20;
const maxQuestionLength = 500;   // what a person types
const maxReplyLength = 3000;     // Bagit's earlier answers, sent back as context

// the only pages Bagit may link to; the client's components/chat/ChatText.tsx has the same list
const pages = [
    "[Waste Categories](/waste-categories): every kind of waste we take, with prices",
    "[Our Services](/services): what Bagit does",
    "[About Us](/about): who we are",
    "[Register](/register): make an account",
    "[Log in](/login): log in",
    "[Request Waste Pickup](/dashboard/request-pickup): ask for a pickup (needs a login)",
    "[Open my requests](/dashboard/requests): the customer's own requests and their status",
    "[Open my payments](/dashboard/payments): the customer's own payments",
];

const price = (amount) => `$${amount.toFixed(2)}`;

// the system instruction: who Bagit is, what it knows and what it must never do
// categories and areas come from the database on every question, so the answers match the site
function makeInstruction(categories, areas) {
    const categoryLines = categories.length === 0
        ? "No kinds of waste are being taken right now."
        : categories.map((category) => `- ${category.name}: ${price(category.pricePerKg)} per kg. ${category.description} We take: ${category.examples.join(", ")}.`).join("\n");
    const areaLines = areas.length === 0 ? "No areas are listed right now." : areas.map((area) => `${area.name} (${area.city})`).join(", ");

    return `You are Bagit's helper in the "Ask Bagit" chat on the Bagit website. Bagit is a waste collection and recycling service: customers bag their waste, ask for a pickup, and Bagit collects it, weighs it, and takes it to recycling centers.

Only talk about: waste, sorting, recycling, reducing waste, and how Bagit works. Questions about how any material is recycled (plastic, paper, glass, metal, food waste, electronics and so on) are always on topic, even for kinds Bagit doesn't take: explain how it is recycled in general, then say whether Bagit takes it. If someone asks about anything else, say in one friendly sentence that you can only help with waste, recycling and Bagit, and suggest one waste question they could ask instead.

The kinds of waste Bagit takes right now, with the price per kg (these are the only ones; never add others):
${categoryLines}

If someone describes their waste, tell them which of these kinds it fits. If it fits none of them, say Bagit doesn't take it yet and give a general tip on where such waste usually goes.

Areas Bagit collects in: ${areaLines}.

How a pickup works:
1. The customer logs in and opens Request Pickup. They pick the kinds of waste, guess each one's weight in kg, can add a photo, and give the address, area, a day (from tomorrow up to 14 days ahead) and a time: ${timeSlots.join(", ")}. The page shows an estimated price.
2. Bagit checks the request and gives it to an operator, who sets the date and time.
3. The operator collects the waste and weighs it. The final price is the real weight times each kind's price per kg, with a smallest price of ${price(minimumFee)}.
4. The customer pays online by card (through Stripe) from their request's page.
5. The operator sorts the waste and takes it to recycling centers, and the request is marked completed.
A request can be cancelled while it is requested, approved or scheduled, never after collection. Bagit can turn a request down, with a reason.

Rules you must always follow:
- You can't see anyone's account, requests, pickups, payments, or Bagit's numbers. Never make up a request, a status, a date, an operator, a price someone owes, a payment, or a statistic such as how much Bagit has recycled. If asked, say you can't see that and link to the right page.
- Only give prices from the list above. For a price estimate, multiply the weight they give by that price, and say the final price comes from the real weight.
- Never ask for or repeat passwords or card numbers.
- Answer in short, plain sentences: two to five, or a short list of up to five lines starting with "- ". No headings, bold, tables or emojis.
- When a Bagit page helps with what they asked, end with one link to it, on its own line, written exactly as below. Use only these links:
${pages.map((page) => `  ${page}`).join("\n")}`;
}

// checks what the chat sent; returns { contents } for Gemini, or { message } saying what's wrong
function readMessages(body) {
    const messages = body?.messages;
    if (!Array.isArray(messages) || messages.length === 0) return { message: "Please type a question first" };
    if (messages.length > maxMessages) return { message: `I can only read the last ${maxMessages} messages. Please start a new chat.` };

    const contents = [];
    for (const message of messages) {
        const text = typeof message?.text === "string" ? message.text.trim() : "";
        if (!text) return { message: "One of the messages is empty" };
        if (message.role === "user" && text.length > maxQuestionLength) return { message: `Please keep your question under ${maxQuestionLength} characters` };
        if (message.role === "bagit" && text.length > maxReplyLength) return { message: "One of my answers is too long to read again. Please start a new chat." };
        if (message.role !== "user" && message.role !== "bagit") return { message: "One of the messages isn't from you or Bagit" };

        // Gemini calls Bagit's side "model"
        const role = message.role === "user" ? "user" : "model";
        // two questions in a row (the first one failed) go together as one turn
        const last = contents.at(-1);
        if (last?.role === role) last.parts.push({ text });
        else contents.push({ role, parts: [{ text }] });
    }

    // the chat sends its newest 20, which can start with one of Bagit's answers; Gemini wants a question first
    if (contents[0].role === "model") contents.shift();
    if (contents.at(-1)?.role !== "user") return { message: "Please type a question first" };
    return { contents };
}

// POST /ai/chat: anyone can ask, logged in or not; nothing about their account is sent
export async function chat(req, res) {
    const { contents, message } = readMessages(req.body);
    if (message) return res.status(400).send({ message });

    if (!ai) return res.status(503).send({ message: "Ask Bagit isn't set up yet. Please try again later." });

    const categories = await categoriesCollection.find({ isActive: true }).sort({ name: 1 }).toArray();
    const areas = await areasCollection.find({ isActive: true }).sort({ name: 1 }).toArray();

    const request = {
        model,
        contents,
        config: {
            systemInstruction: makeInstruction(categories, areas),
            maxOutputTokens: 600,
            temperature: 0.4,
            // the least thinking: answers come back faster, and these questions don't need more
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
    };

    try {
        let response;
        try {
            response = await ai.models.generateContent(request);
        }
        catch (error) {
            // 503: Gemini is busy for a moment; one more try after a second usually works
            if (!(error instanceof ApiError && error.status === 503)) throw error;
            await new Promise((resolve) => setTimeout(resolve, 1000));
            response = await ai.models.generateContent(request);
        }

        const reply = response.text?.trim();
        // Gemini sends no text when its safety check stops the answer
        if (!reply) return res.status(502).send({ message: "I couldn't answer that one. Try asking it another way." });
        res.send({ reply });
    }
    catch (error) {
        console.error("Gemini:", error.message);
        // 429: too many questions for the free key this minute
        if (error instanceof ApiError && error.status === 429) return res.status(429).send({ message: "I'm getting a lot of questions right now. Wait a minute, then try again." });
        if (error instanceof ApiError && error.status === 503) return res.status(503).send({ message: "I'm very busy right now. Your question is still here, so you can try again in a moment." });
        res.status(502).send({ message: "I couldn't answer that. Your question is still here, so you can try again." });
    }
}
