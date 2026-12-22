import "dotenv/config";
import cors from "cors";
import express from "express";
import areasRouter from "./routes/areas.js";
import categoriesRouter from "./routes/categories.js";
import centersRouter from "./routes/centers.js";
import notificationsRouter from "./routes/notifications.js";
import operatorsRouter from "./routes/operators.js";
import requestsRouter from "./routes/requests.js";
import statsRouter from "./routes/stats.js";

const app = express();
const port = process.env.PORT || 8000;

app.use(cors({ origin: process.env.CLIENT_URL }));
app.use(express.json());

// Routes
app.get("/", (req, res) => res.send({ message: "Bagit server is running" }));
app.use("/categories", categoriesRouter);
app.use("/areas", areasRouter);
app.use("/requests", requestsRouter);
app.use("/operators", operatorsRouter);
app.use("/centers", centersRouter);
app.use("/stats", statsRouter);
app.use("/notifications", notificationsRouter);

// No route matched
app.use((req, res) => res.status(404).send({ message: "We can't find that" }));

// Any error thrown in a route ends up here
app.use((error, req, res, next) => {
    console.error(error);
    res.status(500).send({ message: "Something broke on our side. Please try again." });
});

app.listen(port, () => console.log(`Bagit server is running on port ${port}`));
