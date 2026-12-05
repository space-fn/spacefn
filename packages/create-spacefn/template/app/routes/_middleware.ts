import { csrf } from "spacefn";

// Refuses cross-site posts, and any post with the session cookie but no browser signals.
export default csrf({ cookie: "session" });
