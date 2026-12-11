import { Effect, Schema } from "effect";
import { Console } from "spacefn";

import * as Todos from "#modules/todos/todos.ts";

// space todos:add --title "Write docs": a command of the app's own, with the app's services.
export default Console.command({
	description: "Add a todo",
	args: Schema.Struct({ title: Schema.String }),
	run: ({ title }) =>
		Todos.add({ title }).pipe(
			Effect.andThen((todo) => Effect.log(`Added todo ${todo.id}: ${todo.title}`)),
		),
});
