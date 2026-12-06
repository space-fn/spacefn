import { describe, expect, it } from "@effect/vitest";
import { RenamePolicy } from "alchemy/Rename";
import { Effect, Option } from "effect";

import { ownOf } from "../../src/infra/stack.ts";

/** The id a resource is made under, and the former ids it claims. */
const made = (own: ReturnType<typeof ownOf>, id: string) =>
	own(id, (logical) =>
		Effect.map(Effect.serviceOption(RenamePolicy), (former) => ({
			logical,
			former: Option.getOrUndefined(former),
		})),
	);

describe("own", () => {
	it.effect("names a resource after its App, and claims the bare id in a Stack of one", () =>
		Effect.gen(function* () {
			expect(yield* made(ownOf("web", true), "Worker")).toEqual({
				logical: "web-Worker",
				former: ["Worker"],
			});
			// Several Apps, or Observe: no App had the bare id.
			expect(yield* made(ownOf("web", false), "Worker")).toEqual({
				logical: "web-Worker",
				former: undefined,
			});
		}),
	);
});
