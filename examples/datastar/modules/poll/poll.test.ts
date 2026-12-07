import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import { Poll } from "#infra/app.ts";

/** A vote as Datastar's @post sends it: the page's signals, as JSON. */
const vote = (choice: string) => ({
	method: "POST",
	headers: { "content-type": "application/json", "datastar-request": "true" },
	body: JSON.stringify({ poll: { choice, voted: "" } }),
});

const text = (response: Response) => Effect.promise(() => response.text());

describe("the poll", () => {
	it.effect("shows the question, a button per answer and empty results", () =>
		Effect.gen(function* () {
			const poll = yield* testApp(Poll);
			const page = yield* text(yield* poll.fetch("/"));
			expect(page).toContain("<h1>Tabs or spaces?</h1>");
			expect(page).toContain(
				`data-on:click="$poll.choice = &quot;tabs&quot;; @post(&quot;/poll/vote&quot;)"`,
			);
			expect(page).toContain('<poll-meter label="Tabs" value="0"></poll-meter>');
		}),
	);

	it.effect("counts a vote, answers with the signal to patch, and shows it in the results", () =>
		Effect.gen(function* () {
			const poll = yield* testApp(Poll);
			const answer = yield* poll.fetch("/poll/vote", vote("tabs"));
			expect(answer.headers.get("content-type")).toBe("text/event-stream");
			expect(yield* text(answer)).toBe(
				'event: datastar-patch-signals\ndata: signals {"poll":{"voted":"tabs"}}\n\n',
			);
			yield* poll.fetch("/poll/vote", vote("spaces"));
			const page = yield* text(yield* poll.fetch("/"));
			expect(page).toContain('<poll-meter label="Tabs" value="50"></poll-meter>');
			expect(page).toContain("<small>1 vote</small>");
		}),
	);

	it.effect("refuses an answer that isn't one", () =>
		Effect.gen(function* () {
			const poll = yield* testApp(Poll);
			const answer = yield* poll.fetch("/poll/vote", vote("emacs"));
			expect(answer.status).toBe(400);
			const page = yield* text(yield* poll.fetch("/"));
			expect(page).toContain("<small>0 votes</small>");
		}),
	);
});
