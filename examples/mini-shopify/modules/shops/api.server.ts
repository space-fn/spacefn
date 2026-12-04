// What the pages' queries and commands run on the server. The browser calls them over RPC.
import { Effect, Layer } from "effect";

import { CreateShop, FindShop, ListShops } from "./api.ts";
import * as Shops from "./shops.ts";

const refusal = (error: unknown) =>
	typeof error === "object" && error !== null && "_tag" in error && "message" in error
		? error._tag === "Conflict" || error._tag === "NotFound"
			? { _tag: "Refused" as const, message: String(error.message) }
			: undefined
		: undefined;

/**
 * A body that runs with the app's services, captured when the server builds this Layer.
 * A failure the page can't handle is a defect.
 */
const serve = <Args, A, E, R>(body: (args: Args) => Effect.Effect<A, E, R>) =>
	Effect.map(
		Effect.context<R>(),
		(services) => (args: Args) => body(args).pipe(Effect.orDie, Effect.provideContext(services)),
	);

/** The same, but a Conflict or NotFound is the Refused the page shows. */
const serveRefusing = <Args, A, E, R>(body: (args: Args) => Effect.Effect<A, E, R>) =>
	Effect.map(
		Effect.context<R>(),
		(services) => (args: Args) =>
			body(args).pipe(
				Effect.catch((error) => {
					const refused = refusal(error);
					return refused ? Effect.fail(refused) : Effect.die(error);
				}),
				Effect.provideContext(services),
			),
	);

export default Layer.mergeAll(
	ListShops.toLayer(serve(() => Shops.list)),
	FindShop.toLayer(serveRefusing(({ slug }) => Shops.find(slug))),
	CreateShop.toLayer(serveRefusing(Shops.create)),
);
