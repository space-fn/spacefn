import { Effect } from "effect";
import { Endpoint } from "spacefn";

import { layout } from "#lib/ui/layout.ts";
import * as Poll from "#modules/poll/poll.ts";
import { pollPage } from "#modules/poll/views.ts";

// The poll at /. It only connects the poll module to the web.
export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.map(
		Effect.all({ question: Poll.question, results: Poll.results }),
		({ question, results }) =>
			layout(question, pollPage({ question, vote: "/poll/vote", live: "/poll/live", results })),
	),
);
