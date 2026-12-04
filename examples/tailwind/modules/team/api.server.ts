// What the page's Queries run on the server. The browser calls them over RPC.
import { Effect } from "effect";
import { Api } from "spacefn";

import * as Team from "./team.ts";

export default Api.handle({
	TeamTitle: () => Team.title,
	SearchMembers: ({ query }) => Effect.succeed(Team.search(query)),
});
