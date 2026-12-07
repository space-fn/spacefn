import { Schema } from "effect";
import { Model } from "spacefn";

import MainDb from "#space/db/main.ts";

/** A todo, in the `todos` table its migration creates. */
export class Todo extends Model.Class<Todo>("Todo")(
	{ id: Model.Id, title: Schema.String, done: Model.Boolean },
	{ table: "todos", db: MainDb },
) {}
