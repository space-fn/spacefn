import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { Feature, Kv } from "../src/index.ts";
import { setByName } from "../src/services/feature.ts";

class User extends Schema.Class<User>("User")({ id: Schema.Number, email: Schema.String }) {}

const ada = new User({ id: 1, email: "ada@acme.test" });
const bob = new User({ id: 2, email: "bob@else.test" });

describe("Feature", () => {
	it.effect("resolves once per scope and stores the value", () =>
		Effect.gen(function* () {
			let calls = 0;
			const Checkout = Feature.make("checkout", {
				for: User,
				resolve: (user) => {
					calls++;
					return user.email.endsWith("@acme.test");
				},
			});
			expect(yield* Feature.active(Checkout, ada)).toBe(true);
			expect(yield* Feature.active(Checkout, ada)).toBe(true);
			expect(yield* Feature.active(Checkout, bob)).toBe(false);
			expect(calls).toBe(2);
			expect(yield* Kv.get("feature:checkout:1")).toEqual(expect.objectContaining({ value: "1" }));
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("resolves with an Effect, and is off without resolve", () =>
		Effect.gen(function* () {
			const Beta = Feature.make("beta", { for: User, resolve: () => Effect.succeed(true) });
			const Off = Feature.make("off", { for: User });
			expect(yield* Feature.active(Beta, ada)).toBe(true);
			expect(yield* Feature.active(Off, ada)).toBe(false);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("activates per scope or for everyone, and forgets", () =>
		Effect.gen(function* () {
			const Search = Feature.make("search", { for: User, key: (user) => user.email });
			yield* Feature.activate(Search, bob);
			expect(yield* Feature.active(Search, bob)).toBe(true);
			expect(yield* Feature.active(Search, ada)).toBe(false);

			yield* Feature.deactivate(Search);
			expect(yield* Feature.active(Search, bob)).toBe(false);
			yield* Feature.forget(Search);
			expect(yield* Feature.active(Search, bob)).toBe(true);

			// What `space feature:activate search --for ada@acme.test` does.
			yield* setByName("search", "ada@acme.test", true);
			expect(yield* Feature.active(Search, ada)).toBe(true);
		}).pipe(Effect.provide(Kv.memory)),
	);
});
