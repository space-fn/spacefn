// The page at /. The server renders it with its queries' data, and the browser hydrates it.
// Its queries and commands are in modules/todos/api.ts: the browser runs them over RPC.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { AddTodo, Greeting, ListTodos, ToggleTodo } from "#modules/todos/api.ts";

const Message = UiSchema.TaggedEnum({
	UpdatedTitle: { value: Schema.String },
	SubmittedTodo: {},
	ClickedTodo: { id: Schema.Number },
});

export default Html.component({
	name: "TodosPage",
	model: Schema.Struct({ title: Schema.String, untitled: Schema.Boolean }),
	message: Message,
	queries: {
		greeting: { query: Greeting, args: () => ({}) },
		todos: { query: ListTodos, args: () => ({}) },
	},
}).make({
	init: () => ({ title: "", untitled: false }),
	update: {
		UpdatedTitle: ($, { value }) => $.set({ title: value, untitled: false }),
		SubmittedTodo: ($) => {
			const title = $.model.title.trim();
			if (title === "") return $.set({ title: "", untitled: true });
			return $.set({ title: "", untitled: false }).run(AddTodo.make({ title }));
		},
		ClickedTodo: ($, { id }) => $.run(ToggleTodo.make({ id })),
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
