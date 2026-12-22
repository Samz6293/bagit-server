import { db } from "../database/connect.js";

// requestNumber, customer { id, name, email, phone }, items, estimatedFee,
// address, areaId, areaName, pickupDate, timeSlot, instructions,
// status, paymentStatus, history, createdAt
// paymentStatus: UNPAID, PENDING while Stripe’s page is open, PAID, or FAILED after a declined card; the payments collection keeps each try
// fields other features already read:
// areaId: the area's _id as a string
// totalWeight: kg the Operator weighed, missing until collection
// saved later by the Admin and Operator, read by Request Details (all missing until then):
// operator { id, name, phone }: set on approve
// rejectReason: the Admin's reason, set on reject
// pickupDate, timeSlot: the Operator overwrites the customer's choice on schedule
// items[].actualWeight: kg of each kind, set on weighing
// finalFee: weighed kg times each item's saved pricePerKg, set on confirm
// operatorNote: the Operator's note
// collectedDate: "2026-12-19", the day the Operator collected it, and proofImage: an imgbb link or "", both set on weighing
// items[].sorting { recycledWeight, notRecycledWeight, centerName, note, status }: each kind after payment;
//   status is "PENDING" until its two weights add up to actualWeight, then "PROCESSED"; centerName may be ""
// recycling { recycledWeight, centerName, notRecycledWeight, notRecycledReason }: set at the end, on COMPLETED:
//   every kind's sorting added up; centerName is every center used ("Lakeside Plastics and Greenport Recycling") or ""
export const requestsCollection = db.collection("requests");

// one document, { _id: "requests", count }, that hands out the next request number
export const countersCollection = db.collection("counters");

// the pickup times a customer can choose; Request Pickup shows the same list
// the smallest final price: Stripe can't take less than $0.50, so a few kg of glass is raised to it on confirm
// the client's lib/price.ts has the same number; change both together
export const minimumFee = 0.5;

export const timeSlots = ["8 am to 10 am", "10 am to 12 pm", "12 pm to 2 pm", "2 pm to 4 pm", "4 pm to 6 pm"];
