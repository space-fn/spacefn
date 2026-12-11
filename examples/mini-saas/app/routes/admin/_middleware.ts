import { Middleware } from "spacefn";

import { requireAdmin } from "#lib/admin/gate.ts";

// Staff only: everything under /admin but /admin/login needs the admin cookie.
export default Middleware.make(requireAdmin);
