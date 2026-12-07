import { Schema } from "effect";
import { Endpoint } from "spacefn";

import * as Notes from "#modules/notes/notes.ts";

// GET /notes lists the notes; POST /notes adds one.
export default [
	Endpoint.get({ access: "anyone" }).handle(() => Notes.list),
	Endpoint.post({
		body: Schema.Struct({ title: Schema.NonEmptyString }),
		access: "anyone",
	}).handle(({ body }) => Notes.add(body)),
];
