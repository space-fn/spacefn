// What the page's queries and commands run on the server. The browser calls them over RPC.
import { Effect, Layer, Stream } from "effect";

import { AddTodo, Greeting, ListTodos, ToggleTodo } from "./api.ts";
import * as Todos from "./todos.ts";

/**
 * A body that runs with the app's services, captured when the server builds this Layer.
 * A failure the page can't handle is a defect.
 */
const serve = <Args, A, E, R>(body: (args: Args) => Effect.Effect<A, E, R>) =>
	Effect.map(
		Effect.context<R>(),
		(services) => (args: Args) => body(args).pipe(Effect.orDie, Effect.provideContext(services)),
	);

/** The same, for a stream query's body. */
const serveStream = <Args, A, E, R>(body: (args: Args) => Stream.Stream<A, E, R>) =>
	Effect.map(
		Effect.context<R>(),
		(services) => (args: Args) => body(args).pipe(Stream.orDie, Stream.provideContext(services)),
	);

export default Layer.mergeAll(
	Greeting.toLayer(serve(() => Todos.greeting)),
	ListTodos.toLayer(serveStream(() => Todos.live)),
	AddTodo.toLayer(serve(Todos.add)),
	ToggleTodo.toLayer(serve(Todos.toggle)),
);
