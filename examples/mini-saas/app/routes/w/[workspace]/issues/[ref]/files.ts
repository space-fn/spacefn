// POST /w/:workspace/issues/:ref/files: the issue page's upload form. RPC doesn't carry
// files, so the form posts here as multipart and comes back to the issue.
import { Effect, Schema } from "effect";
import { Endpoint, redirect, Upload } from "spacefn";

import { attach } from "#modules/issues/issues.ts";

export default Endpoint.post({
	access: "authenticated",
	params: { workspace: Schema.String, ref: Schema.String },
	body: Schema.Struct({ file: Upload }),
	limits: { maxFiles: 1, maxFileBytes: 5 * 1024 * 1024 },
}).handle(({ user, params, body }) =>
	Effect.as(
		attach(user, params.workspace, params.ref, body.file),
		redirect(`/w/${params.workspace}/issues/${params.ref}`),
	),
);
