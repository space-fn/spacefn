// The todos' queries and commands, as the page sees them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
import { Schema } from "effect";
import { Command, Query } from "effect/ui";

export const Todo = Schema.Struct({
	id: Schema.Number,
	title: Schema.String,
	done: Schema.Boolean,
});

/** Every query that reads the todos, so a change refetches them. */
const Todos = Query.Tag("todos");

export class Greeting extends Query.Service<Greeting>()("todos/Greeting", {
	success: Schema.String,
	staleTime: "Infinity",
}) {}

export class ListTodos extends Query.Service<ListTodos>()("todos/ListTodos", {
	success: Schema.Array(Todo),
	staleTime: "1 minute",
	tags: [Todos],
}) {}

export class AddTodo extends Command.Service<AddTodo>()("todos/AddTodo", {
	args: { title: Schema.NonEmptyString },
	invalidates: () => [Todos],
}) {}

export class ToggleTodo extends Command.Service<ToggleTodo>()("todos/ToggleTodo", {
	args: { id: Schema.Number },
	invalidates: () => [Todos],
}) {}
