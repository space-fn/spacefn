import { csrf } from "spacefn";

// Refuses cross-site posts.
export default csrf({ cookie: "session" });
