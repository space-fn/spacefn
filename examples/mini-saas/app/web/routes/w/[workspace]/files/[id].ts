// GET /w/:workspace/files/:id: an issue's attachment, to members of its workspace.
import { Schema } from "effect";
import { Endpoint } from "spacefn";

import { download } from "#modules/issues/issues.ts";

export default Endpoint.get({
	access: "authenticated",
	params: { workspace: Schema.String, id: Schema.FiniteFromString },
}).handle(({ user, params }) => download(user, params.workspace, params.id));
