// does this person have one of these roles? Runs after verifyToken, which puts the role on req.user
// ...roles collects every argument into a list, so verifyRole("admin") and verifyRole("customer", "admin") both work
export function verifyRole(...roles) {
    return (req, res, next) => {
        if (!roles.includes(req.user.role)) return res.status(403).send({ message: "Your account can't do this" });
        next();
    };
}
