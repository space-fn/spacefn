import { Effect } from "effect";

import { Greeting } from "#config/env.ts";
import MainDb from "#space/db/main.ts";

import { Todo } from "./models.ts";

/** The page's heading, from config/env.ts. */
export const greeting = Effect.gen(function* () {
	return yield* Greeting;
});

export const list = Todo.query().orderBy(Todo.id.asc()).get();

export const add = ({ title }: { readonly title: string }) => Todo.create({ title, done: false });

/** Marks a todo done, or not done, in one statement: `database/main/queries/toggle-todo.sql`. */
export const toggle = ({ id }: { readonly id: number }) => MainDb.toggleTodo({ id });
