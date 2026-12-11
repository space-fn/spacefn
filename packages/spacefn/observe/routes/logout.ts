// Signing out of the dashboard, when it is opened with Observe's token.
import { Endpoint } from "spacefn";
import { signOut } from "spacefn/internal/observe";

export default Endpoint.post({ access: "anyone" }).handle(() => signOut);
