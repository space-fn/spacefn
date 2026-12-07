import { middleware } from "spacefn";

import { requireAdmin } from "#lib/admin/gate.ts";

// Staff only: everything but /login needs the admin cookie.
export default middleware(requireAdmin);
