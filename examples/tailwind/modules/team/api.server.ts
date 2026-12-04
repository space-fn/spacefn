// What the page's queries run on the server. The browser calls them over RPC.
import { Effect, Layer } from "effect";

import { SearchMembers, TeamTitle } from "./api.ts";
import * as Team from "./team.ts";

/**
 * A body that runs with the app's services, captured when the server builds this Layer.
 * A failure the page can't handle is a defect.
 */
const serve = <Args, A, E, R>(body: (args: Args) => Effect.Effect<A, E, R>) =>
	Effect.map(
		Effect.context<R>(),
		(services) => (args: Args) => body(args).pipe(Effect.orDie, Effect.provideContext(services)),
	);

export default Layer.mergeAll(
	TeamTitle.toLayer(serve(() => Team.title)),
	SearchMembers.toLayer(serve(({ query }) => Effect.succeed(Team.search(query)))),
);
