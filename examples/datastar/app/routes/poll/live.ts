import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { Datastar } from "spacefn/datastar";

import * as Poll from "#modules/poll/poll.ts";
import { results } from "#modules/poll/views.ts";

// Datastar opens this when the page loads, and gets the results again after each vote.
export default Endpoint.get({ access: "anyone" }).handle(() =>
	Datastar.watch(
		[Poll.TOPIC],
		Effect.map(Poll.results, (all) => results({ results: all })),
	),
);
