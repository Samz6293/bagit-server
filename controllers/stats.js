import { categoriesCollection } from "../models/category.js";
import { requestsCollection } from "../models/request.js";
import { usersCollection } from "../models/user.js";

// how many months the charts show, this one included
const monthCount = 6;

// the last six months as "2026-07" … "2026-12", oldest first, so a month with nothing still gets a bar
function lastMonths() {
    const months = [];
    const today = new Date();
    for (let back = monthCount - 1; back >= 0; back--) {
        const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1));
        months.push(day.toISOString().slice(0, 7));
    }
    return months;
}

// [{ _id: "2026-12", value: 5 }] → [0, 0, 0, 0, 0, 5], one number per month in lastMonths()
const perMonth = (months, rows) => months.map((month) => rows.find((row) => row._id === month)?.value ?? 0);

// money to the cent, and kg to one decimal, after adding many numbers up
const toCents = (amount) => Math.round(amount * 100) / 100;
const toTenths = (kg) => Math.round(kg * 10) / 10;

// the chart gives each category a fixed colour by its place, so the order is the order categories were added
// (Plastic, Paper, Glass, Metal), never by kg, or a colour would jump to another category when the numbers change
// past the fourth, the rest are added up as "Other", which has its own grey
function orderCategories(rows, categories) {
    const names = categories.map((category) => category.name);
    // a kind no longer in the list (renamed or deleted) goes after the ones that are
    const place = (name) => names.includes(name) ? names.indexOf(name) : names.length;
    const ordered = rows.toSorted((a, b) => place(a._id) - place(b._id)).map((row) => ({ name: row._id, kg: toTenths(row.kg) }));
    if (ordered.length <= 4) return ordered;
    const other = ordered.slice(4).reduce((sum, row) => sum + row.kg, 0);
    return [...ordered.slice(0, 4), { name: "Other", kg: toTenths(other) }];
}

// Everything the Admin's overview shows, worked out inside MongoDB from the real requests: Admin only
export async function getAdminStats(req, res) {
    const months = lastMonths();

    // $facet runs several pipelines over the same requests at once and sends back one document with every answer
    // each pipeline is a list of steps: $match keeps some requests, $group adds them up, $sort and $limit pick the order and how many
    const [facets] = await requestsCollection.aggregate([
        {
            $facet: {
                totals: [
                    {
                        $group: {
                            _id: null,
                            requests: { $sum: 1 },
                            // $cond is an if: 1 when the status matches, else 0, so $sum counts them
                            pending: { $sum: { $cond: [{ $eq: ["$status", "REQUESTED"] }, 1, 0] } },
                            scheduled: { $sum: { $cond: [{ $eq: ["$status", "SCHEDULED"] }, 1, 0] } },
                            completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
                            // $ifNull: a request not weighed yet counts as 0 kg
                            collectedKg: { $sum: { $ifNull: ["$totalWeight", 0] } },
                            recycledKg: { $sum: { $ifNull: ["$recycling.recycledWeight", 0] } },
                            notRecycledKg: { $sum: { $ifNull: ["$recycling.notRecycledWeight", 0] } },
                            // only money the gateway confirmed counts as revenue
                            revenue: { $sum: { $cond: [{ $eq: ["$paymentStatus", "PAID"] }, { $ifNull: ["$finalFee", 0] }, 0] } },
                        },
                    },
                ],
                // requests sent each month; "+06:00" counts the month in Bangladesh time
                requestsByMonth: [
                    { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "+06:00" } }, value: { $sum: 1 } } },
                ],
                // kg and paid money by the month of the pickup: pickupDate is "2026-12-23", so its first 7 letters are the month
                wasteByMonth: [
                    { $match: { totalWeight: { $exists: true } } },
                    { $group: { _id: { $substrBytes: ["$pickupDate", 0, 7] }, value: { $sum: "$totalWeight" } } },
                ],
                revenueByMonth: [
                    { $match: { paymentStatus: "PAID" } },
                    { $group: { _id: { $substrBytes: ["$pickupDate", 0, 7] }, value: { $sum: "$finalFee" } } },
                ],
                // $unwind: one document per kind of waste in each request, so each kind is added up on its own
                byCategory: [
                    { $unwind: "$items" },
                    { $match: { "items.actualWeight": { $exists: true } } },
                    { $group: { _id: "$items.name", kg: { $sum: "$items.actualWeight" } } },
                ],
                byArea: [
                    { $match: { totalWeight: { $exists: true } } },
                    { $group: { _id: "$areaName", kg: { $sum: "$totalWeight" } } },
                    { $sort: { kg: -1 } },
                    { $limit: 5 },
                ],
                byCenter: [
                    { $match: { "recycling.centerName": { $exists: true } } },
                    { $group: { _id: "$recycling.centerName", kg: { $sum: "$recycling.recycledWeight" } } },
                    { $sort: { kg: -1 } },
                    { $limit: 5 },
                ],
                byStatus: [
                    { $group: { _id: "$status", count: { $sum: 1 } } },
                ],
                // $project keeps only what the "Newest requests" list shows
                newest: [
                    { $sort: { createdAt: -1 } },
                    { $limit: 6 },
                    { $project: { requestNumber: 1, "customer.name": 1, createdAt: 1, status: 1, totalWeight: 1, "items.estimatedWeight": 1 } },
                ],
            },
        },
    ]).toArray();

    const totals = facets.totals[0] ?? { requests: 0, pending: 0, scheduled: 0, completed: 0, collectedKg: 0, recycledKg: 0, notRecycledKg: 0, revenue: 0 };
    const customers = await usersCollection.countDocuments({ role: "customer" });
    const operators = await usersCollection.countDocuments({ role: "operator" });

    res.send({
        totals: {
            customers,
            operators,
            requests: totals.requests,
            pending: totals.pending,
            scheduled: totals.scheduled,
            completed: totals.completed,
            collectedKg: toTenths(totals.collectedKg),
            recycledKg: toTenths(totals.recycledKg),
            notRecycledKg: toTenths(totals.notRecycledKg),
            revenue: toCents(totals.revenue),
        },
        months,
        requestsByMonth: perMonth(months, facets.requestsByMonth),
        wasteByMonth: perMonth(months, facets.wasteByMonth).map(toTenths),
        revenueByMonth: perMonth(months, facets.revenueByMonth).map(toCents),
        byCategory: orderCategories(facets.byCategory, await categoriesCollection.find({}, { projection: { name: 1 } }).sort({ _id: 1 }).toArray()),
        byArea: facets.byArea.map((row) => ({ name: row._id, kg: toTenths(row.kg) })),
        byCenter: facets.byCenter.map((row) => ({ name: row._id, kg: toTenths(row.kg) })),
        byStatus: facets.byStatus.map((row) => ({ status: row._id, count: row.count })),
        newest: facets.newest.map((request) => ({
            _id: request._id,
            requestNumber: request.requestNumber,
            customerName: request.customer.name,
            createdAt: request.createdAt,
            status: request.status,
            kg: request.totalWeight ?? request.items.reduce((sum, item) => sum + item.estimatedWeight, 0),
        })),
    });
}
