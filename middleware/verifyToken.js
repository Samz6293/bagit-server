import "dotenv/config";
import { createRemoteJWKSet, jwtVerify } from "jose";

const clientUrl = process.env.CLIENT_URL;
if (!clientUrl) throw new Error("CLIENT_URL is missing from .env");

// Better Auth's public keys: they can check a token, but can't make one
// jose fetches them on the first request, then remembers them
const publicKeys = createRemoteJWKSet(new URL(`${clientUrl}/api/auth/jwks`));

// is this person logged in? Puts their id and role on req.user for whatever runs next
export async function verifyToken(req, res, next) {
    // the header looks like "Bearer <token>"
    const [type, token] = (req.headers.authorization ?? "").split(" ");
    if (type !== "Bearer" || !token) return res.status(401).send({ message: "Please log in first" });

    try {
        // fails if the token was changed, has expired, or came from another site
        const { payload } = await jwtVerify(token, publicKeys, { issuer: clientUrl, audience: clientUrl });
        req.user = { id: payload.sub, role: payload.role };
    }
    catch {
        return res.status(401).send({ message: "Your login has expired. Please log in again." });
    }

    next();
}
