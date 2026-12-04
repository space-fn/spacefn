import { Effect } from "effect";

import { Greeting } from "#infra/env.ts";
import MainDb, { type ListTodosRow } from "#space/db/main.ts";

export type Todo = ListTodosRow;

/** The page's heading, from infra/env.ts. */
export const greeting = Effect.gen(function* () {
	return yield* Greeting;
});

export const list = MainDb.listTodos();

export const add = ({ title }: { readonly title: string }) => MainDb.addTodo({ title });

/** Marks a todo done, or not done. */
export const toggle = ({ id }: { readonly id: number }) => MainDb.toggleTodo({ id });
