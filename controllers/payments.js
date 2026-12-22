import "dotenv/config";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { notify } from "../models/notification.js";
import { paymentsCollection } from "../models/payment.js";
import { requestsCollection } from "../models/request.js";

if (!process.env.STRIPE_SECRET_KEY) throw new Error("STRIPE_SECRET_KEY is missing from .env");

// Stripe's own library: every call goes to Stripe with our secret key, so only this server can make or read payments
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const clientUrl = process.env.CLIENT_URL;

// Stripe counts in cents, and can't take less than 50 cents in dollars
const toCents = (dollars) => Math.round(dollars * 100);
const minCents = 50;

// "Visa card", "Mastercard", from the brand Stripe gives the card: "visa", "mastercard", "amex"...
const brandNames = { visa: "Visa card", mastercard: "Mastercard", amex: "American Express", discover: "Discover card", unionpay: "UnionPay card", jcb: "JCB card", diners: "Diners Club card" };
const toMethod = (brand) => brand ? brandNames[brand] ?? "Card" : "";

// "5 kg of plastic and 3 kg of metal", for the Stripe page and "For" in the payment's details
function describeItems(items) {
    const parts = items.map((item) => `${item.actualWeight} kg of ${item.name.toLowerCase()}`);
    return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

// the one place a Stripe answer turns into our records; the webhook, the result page, Request Details and Pay all use it
// it only believes what it reads from Stripe itself with the secret key, never anything the browser sends
// returns the payment as it is afterwards, or null when we have no payment for that Stripe page
export async function settleSession(sessionId) {
    const payment = await paymentsCollection.findOne({ stripeSessionId: sessionId });
    if (!payment || payment.status === "PAID" || payment.status === "REFUNDED") return payment;

    // expand: Stripe sends the payment's card and its last error inside the session, instead of only their ids
    const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge", "payment_intent.payment_method"] });
    const intent = session.payment_intent && typeof session.payment_intent === "object" ? session.payment_intent : null;
    const brand = intent?.latest_charge?.payment_method_details?.card?.brand ?? intent?.payment_method?.card?.brand;
    const found = { stripePaymentIntentId: intent?.id ?? "", method: toMethod(brand) };

    if (session.payment_status === "paid") {
        // what Stripe took must be what we asked for, for this request; anything else is left alone and logged
        if (session.amount_total !== toCents(payment.amount) || session.metadata?.requestId !== payment.requestId) {
            console.error("A Stripe payment didn't match its request", sessionId);
            return payment;
        }

        // the payment is the lock: only one caller (the webhook or the result page, whichever comes first) gets past this
        const won = await paymentsCollection.findOneAndUpdate(
            { _id: payment._id, status: { $nin: ["PAID", "REFUNDED"] } },
            { $set: { ...found, status: "PAID", paidAt: new Date() } },
            { returnDocument: "after" },
        );
        if (!won) return paymentsCollection.findOne({ _id: payment._id });

        // the status check is in the filter, so a request is marked paid once, by one payment
        const paid = await requestsCollection.findOneAndUpdate(
            { _id: new ObjectId(payment.requestId), status: "AWAITING_PAYMENT" },
            { $set: { status: "PAID", paymentStatus: "PAID" }, $push: { history: { status: "PAID", at: new Date() } } },
            { returnDocument: "after" },
        );

        // the request was already paid through another Stripe page: give this money back, so nobody pays twice
        if (!paid) {
            await stripe.refunds.create({ payment_intent: intent.id });
            return paymentsCollection.findOneAndUpdate({ _id: payment._id }, { $set: { status: "REFUNDED" }, $unset: { paidAt: "" } }, { returnDocument: "after" });
        }

        const link = `/requests/${payment.requestId}`;
        await notify([paid.customer.id], `${paid.requestNumber} is paid: $${payment.amount.toFixed(2)}. Thank you!`, `/dashboard${link}`);
        await notify([paid.operator?.id], `${paid.requestNumber} is paid. You can sort it now`, `/operator${link}`);
        return won;
    }

    // a declined card stays on Stripe's page, so it can be tried again; we only write it down once the page is closed
    if (session.status === "expired") return closePayment(payment, intent, found);

    // still open: keep what Stripe knows so far, the card they tried
    if (found.stripePaymentIntentId) await paymentsCollection.updateOne({ _id: payment._id }, { $set: found });
    return { ...payment, ...found };
}

// a Stripe page that closed without a payment: FAILED if a card was declined on it, CANCELLED if nobody tried
// the request stays AWAITING_PAYMENT, so the customer can pay again
async function closePayment(payment, intent, found) {
    // closing the page clears last_payment_error, but the declined charge stays as the payment's latest_charge
    const isDeclined = !!intent?.last_payment_error || intent?.latest_charge?.status === "failed";
    const status = isDeclined ? "FAILED" : "CANCELLED";
    const closed = await paymentsCollection.findOneAndUpdate(
        { _id: payment._id, status: "PENDING" },
        { $set: { ...found, status } },
        { returnDocument: "after" },
    );
    if (!closed) return paymentsCollection.findOne({ _id: payment._id });

    // only while it waits for payment: a payment that succeeded on another page has already set PAID
    await requestsCollection.updateOne(
        { _id: new ObjectId(payment.requestId), status: "AWAITING_PAYMENT" },
        { $set: { paymentStatus: status === "FAILED" ? "FAILED" : "UNPAID" } },
    );
    return closed;
}

// closes a Stripe page that is still open, so it can't be paid later, then writes down how it ended
// if it was paid at that moment, Stripe refuses to close it, and settling it again marks it paid
async function expireSession(payment) {
    try {
        await stripe.checkout.sessions.expire(payment.stripeSessionId);
    }
    catch {
        // already closed or already paid: settleSession reads which
    }
    return settleSession(payment.stripeSessionId);
}

// Request Details opens with a payment still PENDING: ask Stripe how it went, in case the customer paid
// and closed the tab before our result page, or left Stripe's page and it has since closed
export async function settlePendingPayment(requestId) {
    const payment = await paymentsCollection.findOne({ requestId, status: "PENDING" }, { sort: { createdAt: -1 } });
    if (!payment) return;
    try {
        await settleSession(payment.stripeSessionId);
    }
    catch (error) {
        // Stripe didn't answer: the page still opens, with what we know
        console.error("Stripe didn't answer about a pending payment", error);
    }
}

// the customer's own request, or null; someone else's gets the same answer as a missing one
function ownRequest(req, id) {
    if (typeof id !== "string" || !ObjectId.isValid(id)) return null;
    return requestsCollection.findOne({ _id: new ObjectId(id), "customer.id": req.user.id });
}

// Pay: opens a Stripe payment page for the request's finalFee and sends back its address
// the amount comes from the saved request, never from the browser
export async function startCheckout(req, res) {
    const request = await ownRequest(req, req.body.requestId);
    if (!request) return res.status(404).send({ message: "We can't find that request" });
    if (request.status !== "AWAITING_PAYMENT") return res.status(409).send({ message: `${request.requestNumber} isn’t waiting for a payment` });

    const requestId = request._id.toString();
    const amount = request.finalFee;
    if (toCents(amount) < minCents) return res.status(400).send({ message: "Online payments start at $0.50. Please contact us to pay this one." });

    // close every Stripe page still open for this request first, so two pages can never both be paid
    // if one of them was paid meanwhile, the request is PAID now and there is nothing more to pay
    const open = await paymentsCollection.find({ requestId, status: "PENDING" }).toArray();
    for (const payment of open) await expireSession(payment);
    const latest = await requestsCollection.findOne({ _id: request._id }, { projection: { status: 1 } });
    if (latest.status !== "AWAITING_PAYMENT") return res.status(409).send({ message: `${request.requestNumber} is already paid` });

    const description = describeItems(request.items);
    // Stripe puts the session's own id where {CHECKOUT_SESSION_ID} is, so the result page knows which payment to check
    const session = await stripe.checkout.sessions.create({
        mode: "payment",
        // cards only, so every payment has a card brand to show; the 2026 API calls it allowed_payment_method_types
        allowed_payment_method_types: ["card"],
        line_items: [{
            quantity: 1,
            price_data: { currency: "usd", unit_amount: toCents(amount), product_data: { name: `Bagit pickup ${request.requestNumber}`, description } },
        }],
        customer_email: request.customer.email,
        client_reference_id: requestId,
        metadata: { requestId, customerId: req.user.id },
        payment_intent_data: { metadata: { requestId } },
        success_url: `${clientUrl}/dashboard/payments/result?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${clientUrl}/dashboard/requests/${requestId}?payment=cancelled`,
        // the shortest Stripe allows is 30 minutes; an extra minute so the clocks never disagree
        expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    });

    await paymentsCollection.insertOne({
        requestId,
        requestNumber: request.requestNumber,
        customerId: req.user.id,
        amount,
        currency: "usd",
        description,
        stripeSessionId: session.id,
        stripePaymentIntentId: "",
        status: "PENDING",
        method: "",
        createdAt: new Date(),
    });
    await requestsCollection.updateOne({ _id: request._id, status: "AWAITING_PAYMENT" }, { $set: { paymentStatus: "PENDING" } });

    res.send({ url: session.url });
}

// the customer came back from Stripe with "Back" or the cancel link: close that page and say how it ended
export async function cancelCheckout(req, res) {
    const request = await ownRequest(req, req.body.requestId);
    if (!request) return res.status(404).send({ message: "We can't find that request" });

    const payment = await paymentsCollection.findOne({ requestId: request._id.toString(), status: "PENDING" }, { sort: { createdAt: -1 } });
    // nothing open (the page was already closed, or the link was opened twice): the newest payment says how it ended
    const ended = payment ? await expireSession(payment) : await paymentsCollection.findOne({ requestId: request._id.toString() }, { sort: { createdAt: -1 } });

    res.send({ status: ended?.status ?? "CANCELLED", requestNumber: request.requestNumber });
}

// the result page after Stripe: asks Stripe itself whether this page was paid, and marks it paid if so
export async function getSessionResult(req, res) {
    const payment = await paymentsCollection.findOne({ stripeSessionId: req.params.sessionId, customerId: req.user.id });
    if (!payment) return res.status(404).send({ message: "We can't find that payment" });

    const settled = await settleSession(payment.stripeSessionId);
    res.send(settled);
}

// Stripe calls this by itself when a page is paid or closes, even if the customer never comes back to our site
// the body must stay raw: the signature is worked out from the exact bytes Stripe sent
export async function stripeWebhook(req, res) {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) return res.status(400).send({ message: "Webhooks aren't set up" });

    let event;
    try {
        // fails unless the request was signed with our webhook secret, so nobody else can call this and fake a payment
        event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
    }
    catch {
        return res.status(400).send({ message: "That isn't from Stripe" });
    }

    // what the event says is only a reason to look: settleSession asks Stripe again
    const sessionEvents = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"];
    if (sessionEvents.includes(event.type)) await settleSession(event.data.object.id);

    res.send({ received: true });
}

// The logged-in customer's payments, newest first, for /dashboard/payments
// only the ones where a card was used: PAID and FAILED; an open or left page moved no money
export async function getMyPayments(req, res) {
    const payments = await paymentsCollection
        .find({ customerId: req.user.id, status: { $in: ["PAID", "FAILED"] } })
        .sort({ createdAt: -1 })
        .toArray();
    res.send(payments);
}
