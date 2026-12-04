// The page at /. The server renders it with its queries' data, and the browser hydrates it.
// Its Queries and Commands are in modules/todos/api.ts: the browser runs them over RPC.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { AddTodo, Greeting, ListTodos, ToggleTodo } from "#modules/todos/api.ts";

const Message = UiSchema.TaggedEnum({
	UpdatedTitle: { value: Schema.String },
	SubmittedTodo: {},
	ClickedTodo: { id: Schema.Number },
	RejectedTodo: {},
});

/** A Command whose failure the page shows as the form's alert. */
const orRejected = Command.match({
	onSuccess: () => Component.noop,
	onFailure: () => Message.RejectedTodo(),
});

export default Page.access("anyone")
	.queries({
		greeting: { query: Greeting, args: () => ({}) },
		todos: { query: ListTodos, args: () => ({}) },
	})
	.model(Schema.Struct({ title: Schema.String, untitled: Schema.Boolean }))
	.message(Message)
	.make({
		init: () => ({ title: "", untitled: false }),
		update: {
			UpdatedTitle: ($, { value }) => $.set({ title: value, untitled: false }),
			SubmittedTodo: ($) => {
				const title = $.model.title.trim();
				if (title === "") return $.set({ title: "", untitled: true });
				return $.set({ title: "", untitled: false }).run(AddTodo.make({ title }).pipe(orRejected));
			},
			ClickedTodo: ($, { id }) => $.run(ToggleTodo.make({ id }).pipe(orRejected)),
			RejectedTodo: ($) => $.evolve({ untitled: () => true }),
		},
		head: () => [Head.title("Todos")],
		view: (h, { title, untitled }) =>
			h.main.children(
				h.h1.children(AsyncResult.getOrElse(h.queries.greeting, () => "Todos")),
				h.form.on("submit", Message.SubmittedTodo()).children(
					h.input
						.attr("placeholder", "What needs doing?")
						.value(title)
						.on("input", ({ value }) => Message.UpdatedTitle({ value })),
					h.button.attr("type", "submit").children("Add"),
				),
				untitled ? h.p.attr("role", "alert").children("Give the todo a title.") : null,
				AsyncResult.match(h.queries.todos, {
					onInitial: () => h.p.children("Loading…"),
					onFailure: () => h.p.attr("role", "alert").children("Couldn't load the todos."),
					onSuccess: ({ value }) =>
						h.ul.children(
							...value.map((todo) =>
								h.li.children(
									h.button
										.attr("class", todo.done ? "done" : "")
										.on("click", Message.ClickedTodo({ id: todo.id }))
										.children(todo.title),
								),
							),
						),
				}),
				h.a.attr("href", "/counter").children("Counter"),
			),
	});
