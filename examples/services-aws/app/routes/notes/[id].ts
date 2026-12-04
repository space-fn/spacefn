import { Schema } from "effect";
import { Endpoint } from "spacefn";

import * as Notes from "#modules/notes/notes.ts";

const params = { id: Schema.FiniteFromString };

// GET /notes/:id is the note's attachment; PUT stores it, in the uploads bucket.
export default [
	Endpoint.get({ params, access: "anyone" }).handle(({ params }) => Notes.attachment(params.id)),
	Endpoint.put({
		params,
		body: Schema.Struct({ text: Schema.String }),
		access: "anyone",
	}).handle(({ params, body }) => Notes.attach(params.id, body.text)),
];
