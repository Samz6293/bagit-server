import { db } from "../database/connect.js";

// one document per time a customer opened Stripe's payment page for a request:
// requestId (a string), requestNumber, customerId, amount (dollars, from the request's finalFee), currency,
// description ("5 kg of plastic and 3 kg of metal"), stripeSessionId, stripePaymentIntentId (the transaction id, once they tried a card),
// status, method ("Visa card", once they tried a card), createdAt, paidAt (only when PAID)
// status: PENDING while Stripe's page is open, then PAID, FAILED (a card was declined), CANCELLED (they left without paying)
// or REFUNDED (a second payment for a request that was already paid, given back at once; it should never happen)
export const paymentsCollection = db.collection("payments");

// one document per Stripe page: a second insert with the same session id fails instead of making a second payment
// createIndex does nothing when the index already exists, so it is safe on every start
paymentsCollection.createIndex({ stripeSessionId: 1 }, { unique: true }).catch((error) => console.error("The payments index didn't save", error));
