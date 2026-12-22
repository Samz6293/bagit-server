import { usersCollection } from "../models/user.js";
import { mongoClient } from "./connect.js";

// the Admin's secure first setup: only someone with this server's .env (the database password) can run it
// first register the account on the website like anyone else, then: npm run make-admin -- sara@example.com
// registering always makes a customer, so this is the only way an Admin is made
const email = process.argv[2]?.trim().toLowerCase();

if (!email) {
    console.log("Write the email after the command: npm run make-admin -- sara@example.com");
}
else {
    const result = await usersCollection.updateOne({ email }, { $set: { role: "admin" } });
    if (result.matchedCount === 0) console.log(`Nobody has registered with ${email} yet. Register on the website first.`);
    else console.log(`${email} is now the Admin. Login again to see the Admin dashboard.`);
}

await mongoClient.close();
