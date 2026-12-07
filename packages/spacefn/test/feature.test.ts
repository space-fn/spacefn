import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";

import { Feature, Kv, KvError } from "../src/index.ts";
import { setByName } from "../src/services/feature.ts";

class User extends Schema.Class<User>("User")({ id: Schema.Number, email: Schema.String }) {}

const ada = new User({ id: 1, email: "ada@acme.test" });
const bob = new User({ id: 2, email: "bob@else.test" });

/** A scope whose key its owner chose. */
class Handle extends Schema.Class<Handle>("Handle")({ handle: Schema.String }) {}
const at = (handle: string) => new Handle({ handle });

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

	it.effect("decides each time with remember: false, but keeps what was activated", () =>
		Effect.gen(function* () {
			let plan = "free";
			const Board = Feature.make("board", {
				for: User,
				resolve: () => plan === "pro",
				remember: false,
			});
			expect(yield* Feature.active(Board, ada)).toBe(false);
			expect(Option.isNone(yield* Kv.get("feature:board:1"))).toBe(true);
			plan = "pro";
			expect(yield* Feature.active(Board, ada)).toBe(true);
			yield* Feature.deactivate(Board, ada);
			expect(yield* Feature.active(Board, ada)).toBe(false);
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

	it.effect("gives one request one answer, until that request changes it", () =>
		Effect.gen(function* () {
			const Beta = Feature.make("beta", { for: User });
			const inRequest = Effect.provideService(
				HttpServerRequest.HttpServerRequest,
				HttpServerRequest.fromWeb(new Request("https://app.test/")),
			);
			yield* Effect.gen(function* () {
				expect(yield* Feature.active(Beta, ada)).toBe(false);
				// Someone else turns it on while this request runs.
				yield* setByName("beta", undefined, true);
				expect(yield* Feature.active(Beta, ada)).toBe(false);
				yield* Feature.deactivate(Beta);
				yield* Feature.activate(Beta, bob);
				yield* Feature.forget(Beta);
				expect(yield* Feature.active(Beta, bob)).toBe(true);
			}).pipe(inRequest);
			// Outside a request, each check reads the store.
			yield* setByName("beta", undefined, true);
			expect(yield* Feature.active(Beta, ada)).toBe(true);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("answers with resolve, unsaved, while Kv is down", () => {
		const stored = new Map<string, string>();
		let up = false;
		const failing = (operation: "get" | "set", key: string) =>
			Effect.fail(new KvError({ operation, key, cause: new Error("down") }));
		const kv = Layer.succeed(Kv, {
			get: (key) =>
				up ? Effect.succeed(Option.fromNullishOr(stored.get(key))) : failing("get", key),
			set: (key, value) =>
				up ? Effect.sync(() => void stored.set(key, value)) : failing("set", key),
			delete: (key) => Effect.sync(() => void stored.delete(key)),
		});
		return Effect.gen(function* () {
			const Beta = Feature.make("beta", { for: User, resolve: (user) => user.id === 1 });
			expect(yield* Feature.active(Beta, ada)).toBe(true);
			expect(yield* Feature.active(Beta, bob)).toBe(false);
			expect(stored.size).toBe(0);
			up = true;
			expect(yield* Feature.active(Beta, ada)).toBe(true);
			expect([...stored]).toEqual([["feature:beta:1", "1"]]);
		}).pipe(Effect.provide(kv));
	});

	it.effect("keeps a scope whose key is * apart from everyone", () =>
		Effect.gen(function* () {
			const Beta = Feature.make("beta", {
				for: Handle,
				key: (scope) => scope.handle,
				resolve: (scope) => scope.handle === "*",
			});
			// Someone who chose the handle "*" gets their own answer, and only they do.
			expect(yield* Feature.active(Beta, at("*"))).toBe(true);
			expect(yield* Feature.active(Beta, at("ada"))).toBe(false);
			yield* setByName("beta", "*", false);
			expect(yield* Feature.active(Beta, at("*"))).toBe(false);
			yield* Feature.activate(Beta);
			expect(yield* Feature.active(Beta, at("ada"))).toBe(true);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("keeps a colon in a name apart from one in a scope's key", () =>
		Effect.gen(function* () {
			const One = Feature.make("a:b", { for: Handle, key: (scope) => scope.handle });
			const Two = Feature.make("a", { for: Handle, key: (scope) => scope.handle });
			yield* Feature.activate(One, at("c"));
			expect(yield* Feature.active(Two, at("b:c"))).toBe(false);
			expect(yield* Feature.active(One, at("c"))).toBe(true);
			// A plain name and key are stored as before.
			expect(yield* Kv.get("feature:a:b%3Ac")).toEqual(expect.objectContaining({ value: "0" }));
		}).pipe(Effect.provide(Kv.memory)),
	);
});
