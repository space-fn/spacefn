import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";

import { NotFound } from "../src/http/errors.ts";
import { Query } from "../src/ui/define.ts";
import { bindParams } from "../src/ui/params.ts";

const FindIssue = Query.make("FindIssue", {
	payload: { workspace: Schema.String, ref: Schema.FiniteFromString },
	success: Schema.String,
	errors: [NotFound],
	access: "anyone",
	staleTime: "1 second",
});

const bind = (raw: Record<string, string>) =>
	bindParams({ workspace: Schema.String, ref: FindIssue }, raw, (_, payload) =>
		Effect.succeed(payload),
	).pipe(Effect.option, Effect.runSync);

describe("bindParams", () => {
	it("gives a Query param the parent segments its payload names", () => {
		expect(bind({ workspace: "acme", ref: "7" })).toEqual(
			Option.some({ workspace: "acme", ref: { workspace: "acme", ref: 7 } }),
		);
	});

	it("names nothing when a segment its payload needs doesn't decode", () => {
		expect(bind({ workspace: "acme", ref: "x" })._tag).toBe("None");
	});
});
