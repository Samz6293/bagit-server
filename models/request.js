import { db } from "../database/connect.js";

// requestNumber, customer { id, name, email, phone }, items, estimatedFee,
// address, areaId, areaName, pickupDate, timeSlot, instructions,
// status, paymentStatus, history, createdAt
// fields other features already read:
// areaId: the area's _id as a string
// totalWeight: kg the Operator weighed, missing until collection
export const requestsCollection = db.collection("requests");

// one document, { _id: "requests", count }, that hands out the next request number
export const countersCollection = db.collection("counters");

// the pickup times a customer can choose; Request Pickup shows the same list
export const timeSlots = ["8 am to 10 am", "10 am to 12 pm", "12 pm to 2 pm", "2 pm to 4 pm", "4 pm to 6 pm"];
