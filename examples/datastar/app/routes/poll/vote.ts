import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { Datastar } from "spacefn/datastar";

import * as Poll from "#modules/poll/poll.ts";

// A Datastar @post with the page's signals: it answers with signals to patch, not a page.
export default Endpoint.post({ body: Poll.Vote, access: "anyone" }).handle(({ body }) =>
	Effect.andThen(
		Poll.vote(body.poll.choice),
		Datastar.sse([Datastar.patchSignals({ poll: { voted: body.poll.choice } })]),
	),
);
