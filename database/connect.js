import "dotenv/config";
import { MongoClient } from "mongodb";

if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is missing from .env");

// the driver connects by itself on the first query
export const client = new MongoClient(process.env.MONGODB_URI);
export const db = client.db("bagit");
