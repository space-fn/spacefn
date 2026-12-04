import { Effect } from "effect";
import { Bus } from "spacefn";

import Env from "#configs/env.ts";
import MainDb, { type ListTodosRow } from "#space/db/main.ts";

/** The Bus topic every change to the todos is announced on. */
export const TOPIC = "todos";

export type Todo = ListTodosRow;

/** The page's heading, from configs/env.ts. */
export const greeting = Effect.gen(function* () {
	return (yield* Env).GREETING;
});

export const list = MainDb.listTodos();

/** The todos, then again after each change, for as long as it's read. */
export const live = Bus.watch([TOPIC], list);

/** Adds a todo, and tells every open page. */
export const add = ({ title }: { readonly title: string }) =>
	MainDb.addTodo({ title }).pipe(Effect.andThen(Bus.publish(TOPIC, "changed")));

/** Marks a todo done, or not done, and tells every open page. */
export const toggle = ({ id }: { readonly id: number }) =>
	MainDb.toggleTodo({ id }).pipe(Effect.andThen(Bus.publish(TOPIC, "changed")));
