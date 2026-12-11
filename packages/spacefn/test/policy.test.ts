import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Layer, Option, Schema } from "effect";

import { Auth } from "../src/auth/auth.ts";
import { Policy } from "../src/auth/policy.ts";
import { Role } from "../src/auth/role.ts";
import { runCheck } from "../src/http/access.ts";
import { Forbidden, NotFound, Unauthorized } from "../src/http/errors.ts";
import type { Access } from "../src/ui/access.ts";
import { Command } from "../src/ui/define.ts";

declare module "../src/ui/access.ts" {
	interface Register {
		roles: "admin" | "editor";
	}
}

interface Account {
	readonly id: number;
	readonly roles: readonly Role[];
}

class Post {
	readonly id: number;
	readonly authorId: number;
	readonly published: boolean;
	constructor(id: number, authorId: number, published: boolean) {
		this.id = id;
		this.authorId = authorId;
		this.published = published;
	}
}

const me = (user: object) => user as Account;

const PostPolicy = Policy.make(Post, {
	before: ({ user }) => (Role.of(user).includes("admin") ? true : undefined),
	view: ({ user, model }) => model.published || model.authorId === me(user).id,
	update: ({ user, model }) =>
		Effect.succeed(model.authorId === me(user).id || Role.of(user).includes("editor")),
	delete: () => false,
});

const posts = new Map([
	[1, new Post(1, 7, false)],
	[2, new Post(2, 8, true)],
]);
const find = (id: number) => Effect.succeed(Option.fromNullishOr(posts.get(id)));

const ada: Account = { id: 7, roles: [] };
const bob: Account = { id: 8, roles: [] };
const root: Account = { id: 9, roles: ["admin"] };
const eve: Account = { id: 10, roles: ["editor"] };

describe("Policy", () => {
	it.effect("asks the Action's rule, which may answer a boolean or an Effect", () =>
		Effect.gen(function* () {
			const draft = posts.get(1)!;
			expect(yield* PostPolicy.allows("view", draft, { user: ada })).toBe(true);
			expect(yield* PostPolicy.allows("view", draft, { user: bob })).toBe(false);
			expect(yield* PostPolicy.allows("view", posts.get(2)!, { user: bob })).toBe(true);
			expect(yield* PostPolicy.allows("update", draft, { user: ada })).toBe(true);
			expect(yield* PostPolicy.allows("update", draft, { user: bob })).toBe(false);
			expect(yield* PostPolicy.allows("update", draft, { user: eve })).toBe(true);
		}),
	);

	it.effect("lets before decide first, and falls through on undefined", () =>
		Effect.gen(function* () {
			expect(yield* PostPolicy.allows("delete", posts.get(1)!, { user: root })).toBe(true);
			expect(yield* PostPolicy.allows("delete", posts.get(1)!, { user: ada })).toBe(false);
			const Strict = Policy.make(Post, {
				before: () => Effect.succeed(false),
				view: () => true,
			});
			expect(yield* Strict.allows("view", posts.get(2)!, { user: root })).toBe(false);
		}),
	);

	it.effect("authorize fails with Forbidden when the rule says no", () =>
		Effect.gen(function* () {
			yield* PostPolicy.authorize("update", posts.get(1)!, { user: ada });
			const refused = yield* Effect.exit(
				PostPolicy.authorize("update", posts.get(1)!, { user: bob }),
			);
			expect(refused).toEqual(Exit.fail(new Forbidden({})));
		}),
	);

	it.effect("asks for the signed-in user when no user is passed", () =>
		Effect.gen(function* () {
			const draft = posts.get(1)!;
			const as = (user: Account | undefined) =>
				Layer.succeed(Auth, { current: Effect.succeed(Option.fromNullishOr(user)) } as never);
			expect(yield* PostPolicy.allows("update", draft).pipe(Effect.provide(as(ada)))).toBe(true);
			expect(yield* PostPolicy.allows("update", draft).pipe(Effect.provide(as(bob)))).toBe(false);
			yield* PostPolicy.authorize("update", draft).pipe(Effect.provide(as(ada)));
			const forbidden = yield* Effect.exit(
				PostPolicy.authorize("update", draft).pipe(Effect.provide(as(bob))),
			);
			expect(forbidden).toEqual(Exit.fail(new Forbidden({})));
			// Nobody signed in: never allowed, and authorize asks them to sign in.
			expect(
				yield* PostPolicy.allows("view", posts.get(2)!).pipe(Effect.provide(as(undefined))),
			).toBe(false);
			const nobody = yield* Effect.flip(
				PostPolicy.authorize("view", posts.get(2)!).pipe(Effect.provide(as(undefined))),
			);
			expect(nobody).toBeInstanceOf(Unauthorized);
		}),
	);

	it.effect("can is a Check: the loader's row goes to the rule, no row is NotFound", () =>
		Effect.gen(function* () {
			const access: Access<{ readonly id: number }> = {
				authenticated: PostPolicy.can("update", ({ payload }) => find(payload.id)),
			};
			yield* runCheck(access as never, { user: ada, payload: { id: 1 } });
			const refused = yield* Effect.exit(
				runCheck(access as never, { user: bob, payload: { id: 1 } }),
			);
			expect(refused).toEqual(Exit.fail(new Forbidden({})));
			const missing = yield* Effect.exit(
				runCheck(access as never, { user: ada, payload: { id: 3 } }),
			);
			expect(missing).toEqual(Exit.fail(new NotFound({})));
		}),
	);

	it.effect("can takes a loaded Model as is, as a Page's params give it", () =>
		Effect.gen(function* () {
			const access: Access<unknown, { readonly post: Post }> = {
				authenticated: PostPolicy.can("view", ({ params }) => params.post),
			};
			const params = { post: posts.get(1)! };
			yield* runCheck(access as never, { user: ada, payload: {}, params });
			const refused = yield* Effect.exit(
				runCheck(access as never, { user: bob, payload: {}, params }),
			);
			expect(refused).toEqual(Exit.fail(new Forbidden({})));
		}),
	);

	it("types the Actions from the Policy's keys, and the loader from access", () => {
		expectTypeOf(PostPolicy.allows).parameter(0).toEqualTypeOf<"view" | "update" | "delete">();
		// @ts-expect-error: the Policy declares no `publish`
		void PostPolicy.allows("publish", posts.get(1)!, { user: ada });
		// @ts-expect-error: `before` is not an Action
		void PostPolicy.allows("before", posts.get(1)!, { user: ada });
		const Rename = Command.make("RenamePost", {
			payload: { id: Schema.Number, title: Schema.String },
			access: {
				authenticated: PostPolicy.can("update", ({ payload }) => {
					expectTypeOf(payload.id).toEqualTypeOf<number>();
					return find(payload.id);
				}),
			},
		});
		expect(Rename.access).toHaveProperty("authenticated");
	});
});

describe("Role", () => {
	it("reads the user's roles column", () => {
		expect(Role.of(root)).toEqual(["admin"]);
		expect(Role.of(eve).includes("admin")).toBe(false);
		// A user row without the column has no Role.
		expect(Role.of({ id: 1 })).toEqual([]);
	});

	it.effect("has is a Check for the signed-in user", () =>
		Effect.gen(function* () {
			const access: Access<unknown> = Role.has("admin");
			yield* runCheck(access as never, { user: root, payload: {} });
			const refused = yield* Effect.exit(runCheck(access as never, { user: ada, payload: {} }));
			expect(refused).toEqual(Exit.fail(new Forbidden({})));
		}),
	);

	it("types Roles from Register", () => {
		expectTypeOf<Role>().toEqualTypeOf<"admin" | "editor">();
		// @ts-expect-error: `owner` is not a registered Role
		void Role.has("owner");
		// @ts-expect-error: `owner` is not a registered Role
		void Role.of(root).includes("owner");
	});
});
