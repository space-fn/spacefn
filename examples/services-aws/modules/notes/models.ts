import { Schema } from "effect";
import { Model } from "spacefn";

import MainDb from "#space/db/main.ts";

/** A note, in the `notes` table its migration creates. */
export class Note extends Model.Class<Note>("Note")(
	{ id: Model.Id, title: Schema.String, pinned: Model.Boolean },
	{ table: "notes", db: MainDb },
) {}
