# Bagit (server)

The API behind [Bagit](https://github.com/Samz6293/bagit-client), a waste collection and recycling platform. Express and MongoDB, with Stripe for payments and Google Gemini for the Ask Bagit chat.

- **Live API:** https://bagit-server-five.vercel.app/
- **Live site:** https://bagit-smz.vercel.app/
- **Code:** [bagit-server](https://github.com/Samz6293/bagit-server) (this repo) and [bagit-client](https://github.com/Samz6293/bagit-client)

## What it does

- **Logins and roles:** the website logs people in with Better Auth and sends a signed JWT. `verifyToken` checks it against the website's public keys, and `verifyRole` lets only the right role in. Customers and operators only ever reach their own requests and jobs; anyone else's gets 404.
- **Pickup requests** that move through `REQUESTED → APPROVED → SCHEDULED → COLLECTED → AWAITING_PAYMENT → PAID → COMPLETED`. Every status change is checked in the same database write, so two people acting at once can't skip or repeat a step.
- **Prices from the server only:** the request saves each category's price; the final price is the weighed kg times that price, worked out inside MongoDB. The browser never sends a price.
- **Payments with Stripe Checkout:** only Stripe decides what is paid. The signed webhook and the result page both check the session with Stripe, the amount and the request, and lock the payment record, so a request is never paid or counted twice.
- **Dashboard numbers** from MongoDB aggregation pipelines (`$facet`, `$group`, `$unwind`): waste by category, recycled or not, monthly waste and revenue, by area, by center, by status.
- **Ask Bagit:** `POST /ai/chat` sends the recent conversation to Gemini with an instruction built from the active categories, prices and areas. It stays on waste and Bagit and never makes up records. The key never leaves the server.
- **Notifications** saved in MongoDB for each person at every step.

## Run it on your computer

You need Node.js 20 or newer and a MongoDB database.

```bash
npm install
```

Make a `.env` file:

| Variable | What it is |
|---|---|
| `PORT` | Port to run on, such as `8080` |
| `CLIENT_URL` | The website's address, such as `http://localhost:3000`: allowed by CORS, and where the login keys come from |
| `MONGODB_URI` | The database |
| `STRIPE_SECRET_KEY` | A Stripe test key, `sk_test_…` |
| `STRIPE_WEBHOOK_SECRET` | From `stripe listen` or the webhook in Stripe's dashboard |
| `GEMINI_API_KEY` | From https://aistudio.google.com/apikey |

Then:

```bash
npm run seed
```

```bash
npm start
```

`npm run seed` adds the starting waste categories. To make the first Admin, register on the website, then run `npm run make-admin -- their@email.com`.

## Routes

| Path | Who |
|---|---|
| `GET /categories`, `GET /areas` | Anyone (active only) |
| `POST /ai/chat` | Anyone |
| `GET /categories/all`, `POST`, `PATCH`, `DELETE /categories/:id` | Admin |
| `GET /areas/all`, `POST`, `PATCH`, `DELETE /areas/:id` | Admin |
| `GET /centers` | Operator, Admin |
| `GET /centers/all`, `POST`, `PATCH`, `DELETE /centers/:id` | Admin |
| `GET`, `PATCH /operators/:id`, `PATCH /operators/:id/active`, `DELETE /operators/:id` | Admin |
| `POST /requests`, `GET /requests/mine`, `GET /requests/:id` | Customer |
| `PATCH /requests/:id/cancel` | Customer (their own), Admin |
| `GET /requests/all`, `PATCH /requests/:id/assign`, `PATCH /requests/:id/reject` | Admin |
| `GET /requests/jobs`, `GET /requests/jobs/:id`, `PATCH /requests/:id/schedule`, `/weigh`, `/confirm`, `/recycling` | Operator (their own jobs) |
| `POST /payments/checkout`, `POST /payments/cancel`, `GET /payments/mine`, `GET /payments/session/:id` | Customer |
| `POST /payments/webhook` | Stripe (signed) |
| `GET /stats/admin`, `/stats/operator`, `/stats/customer` | That role |
| `GET /notifications`, `PATCH /notifications/read`, `PATCH /notifications/:id/read` | Anyone logged in (their own) |

Every error comes back as `{ message }`, written so the website can show it to the person.
