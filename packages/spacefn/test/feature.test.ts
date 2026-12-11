import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";

import { Feature, KvError } from "../src/index.ts";
import { setByName } from "../src/services/feature.ts";
import { Kv } from "../src/services/kv.ts";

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
				per: User,
				resolve: (user) => {
					calls++;
					return user.email.endsWith("@acme.test");
				},
			});
			expect(yield* Checkout.active(ada)).toBe(true);
			expect(yield* Checkout.active(ada)).toBe(true);
			expect(yield* Checkout.active(bob)).toBe(false);
			expect(calls).toBe(2);
			expect(yield* Kv.get("feature:checkout:1")).toEqual(expect.objectContaining({ value: "1" }));
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("decides each time with remember: false, but keeps what was activated", () =>
		Effect.gen(function* () {
			let plan = "free";
			const Board = Feature.make("board", {
				per: User,
				resolve: () => plan === "pro",
				remember: false,
			});
			expect(yield* Board.active(ada)).toBe(false);
			expect(Option.isNone(yield* Kv.get("feature:board:1"))).toBe(true);
			plan = "pro";
			expect(yield* Board.active(ada)).toBe(true);
			yield* Board.deactivate(ada);
			expect(yield* Board.active(ada)).toBe(false);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("resolves with an Effect, and is off without resolve", () =>
		Effect.gen(function* () {
			const Beta = Feature.make("beta", { per: User, resolve: () => Effect.succeed(true) });
			const Off = Feature.make("off", { per: User });
			expect(yield* Beta.active(ada)).toBe(true);
			expect(yield* Off.active(ada)).toBe(false);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("activates per scope or for everyone, and deletes", () =>
		Effect.gen(function* () {
			const Search = Feature.make("search", { per: User, key: (user) => user.email });
			expectTypeOf(Search.name).toEqualTypeOf<"search">();
			yield* Search.activate(bob);
			expect(yield* Search.active(bob)).toBe(true);
			expect(yield* Search.active(ada)).toBe(false);

			yield* Search.deactivate();
			expect(yield* Search.active(bob)).toBe(false);
			yield* Search.delete();
			expect(yield* Search.active(bob)).toBe(true);

			// What `space feature:activate search --for ada@acme.test` does.
			yield* setByName("search", "ada@acme.test", true);
			expect(yield* Search.active(ada)).toBe(true);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("gives one request one answer, until that request changes it", () =>
		Effect.gen(function* () {
			const Beta = Feature.make("beta", { per: User });
			const inRequest = Effect.provideService(
				HttpServerRequest.HttpServerRequest,
				HttpServerRequest.fromWeb(new Request("https://app.test/")),
			);
			yield* Effect.gen(function* () {
				expect(yield* Beta.active(ada)).toBe(false);
				// Someone else turns it on while this request runs.
				yield* setByName("beta", undefined, true);
				expect(yield* Beta.active(ada)).toBe(false);
				yield* Beta.deactivate();
				yield* Beta.activate(bob);
				yield* Beta.delete();
				expect(yield* Beta.active(bob)).toBe(true);
			}).pipe(inRequest);
			// Outside a request, each check reads the store.
			yield* setByName("beta", undefined, true);
			expect(yield* Beta.active(ada)).toBe(true);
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
			const Beta = Feature.make("beta", { per: User, resolve: (user) => user.id === 1 });
			expect(yield* Beta.active(ada)).toBe(true);
			expect(yield* Beta.active(bob)).toBe(false);
			expect(stored.size).toBe(0);
			up = true;
			expect(yield* Beta.active(ada)).toBe(true);
			expect([...stored]).toEqual([["feature:beta:1", "1"]]);
		}).pipe(Effect.provide(kv));
	});

	it.effect("keeps a scope whose key is * apart from everyone", () =>
		Effect.gen(function* () {
			const Beta = Feature.make("beta", {
				per: Handle,
				key: (scope) => scope.handle,
				resolve: (scope) => scope.handle === "*",
			});
			// Someone who chose the handle "*" gets their own answer, and only they do.
			expect(yield* Beta.active(at("*"))).toBe(true);
			expect(yield* Beta.active(at("ada"))).toBe(false);
			yield* setByName("beta", "*", false);
			expect(yield* Beta.active(at("*"))).toBe(false);
			yield* Beta.activate();
			expect(yield* Beta.active(at("ada"))).toBe(true);
		}).pipe(Effect.provide(Kv.memory)),
	);

	it.effect("keeps a colon in a name apart from one in a scope's key", () =>
		Effect.gen(function* () {
			const One = Feature.make("a:b", { per: Handle, key: (scope) => scope.handle });
			const Two = Feature.make("a", { per: Handle, key: (scope) => scope.handle });
			yield* One.activate(at("c"));
			expect(yield* Two.active(at("b:c"))).toBe(false);
			expect(yield* One.active(at("c"))).toBe(true);
			// A plain name and key are stored as before.
			expect(yield* Kv.get("feature:a:b%3Ac")).toEqual(expect.objectContaining({ value: "0" }));
		}).pipe(Effect.provide(Kv.memory)),
	);
});
