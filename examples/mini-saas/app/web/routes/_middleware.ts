import { csrf } from "spacefn";

// Refuses cross-site posts. API tokens skip it: a Bearer request carries no cookie.
export default csrf({ cookie: "session" });
