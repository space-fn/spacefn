// The todos' Queries and Commands, as the page sees them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
import { Schema } from "effect";
import { Command, Query } from "spacefn/ui";

export const Todo = Schema.Struct({
	id: Schema.Number,
	title: Schema.String,
	done: Schema.Boolean,
});

export const Greeting = Query.make("Greeting", {
	success: Schema.String,
	access: "anyone",
	staleTime: "Infinity",
});

export const ListTodos = Query.make("ListTodos", {
	success: Schema.Array(Todo),
	access: "anyone",
	staleTime: "5 seconds",
});

/** Adds a todo; the page then fetches the todos again. */
export const AddTodo = Command.make("AddTodo", {
	payload: { title: Schema.NonEmptyString },
	access: "anyone",
	invalidates: () => [ListTodos],
});

export const ToggleTodo = Command.make("ToggleTodo", {
	payload: { id: Schema.Number },
	access: "anyone",
	invalidates: () => [ListTodos],
});
