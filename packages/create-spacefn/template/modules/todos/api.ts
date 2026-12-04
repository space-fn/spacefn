// The todos' queries and commands, as the page sees them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
import { Schema } from "effect";
import { Command, Query } from "effect/ui";

export const Todo = Schema.Struct({
	id: Schema.Number,
	title: Schema.String,
	done: Schema.Boolean,
});

export class Greeting extends Query.Service<Greeting>()("todos/Greeting", {
	success: Schema.String,
	staleTime: "Infinity",
}) {}

/** The todos, sent again whenever anyone changes them: every open page stays current. */
export class ListTodos extends Query.StreamService<ListTodos>()("todos/ListTodos", {
	success: Schema.Array(Todo),
}) {}

export class AddTodo extends Command.Service<AddTodo>()("todos/AddTodo", {
	args: { title: Schema.NonEmptyString },
}) {}

export class ToggleTodo extends Command.Service<ToggleTodo>()("todos/ToggleTodo", {
	args: { id: Schema.Number },
}) {}
