import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Option, Schema } from "effect";

import { Policy } from "../src/auth/policy.ts";
import { Role } from "../src/auth/role.ts";
import { Forbidden, NotFound } from "../src/errors.ts";
import { runCheck } from "../src/http/access.ts";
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

const PostPolicy = Policy.for(Post, {
	before: ({ user }) => (Role.has(user, "admin") ? true : undefined),
	view: ({ user, model }) => model.published || model.authorId === me(user).id,
	update: ({ user, model }) =>
		Effect.succeed(model.authorId === me(user).id || Role.has(user, "editor")),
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
			expect(yield* PostPolicy.allows("view", ada, draft)).toBe(true);
			expect(yield* PostPolicy.allows("view", bob, draft)).toBe(false);
			expect(yield* PostPolicy.allows("view", bob, posts.get(2)!)).toBe(true);
			expect(yield* PostPolicy.allows("update", ada, draft)).toBe(true);
			expect(yield* PostPolicy.allows("update", bob, draft)).toBe(false);
			expect(yield* PostPolicy.allows("update", eve, draft)).toBe(true);
		}),
	);

	it.effect("lets before decide first, and falls through on undefined", () =>
		Effect.gen(function* () {
			expect(yield* PostPolicy.allows("delete", root, posts.get(1)!)).toBe(true);
			expect(yield* PostPolicy.allows("delete", ada, posts.get(1)!)).toBe(false);
			const Strict = Policy.for(Post, {
				before: () => Effect.succeed(false),
				view: () => true,
			});
			expect(yield* Strict.allows("view", root, posts.get(2)!)).toBe(false);
		}),
	);

	it.effect("authorize fails with Forbidden when the rule says no", () =>
		Effect.gen(function* () {
			yield* PostPolicy.authorize("update", ada, posts.get(1)!);
			const refused = yield* Effect.exit(PostPolicy.authorize("update", bob, posts.get(1)!));
			expect(refused).toEqual(Exit.fail(new Forbidden({})));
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
				authenticated: PostPolicy.can("view", ({ params }) => Effect.succeed(params.post)),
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
		void PostPolicy.allows("publish", ada, posts.get(1)!);
		// @ts-expect-error: `before` is not an Action
		void PostPolicy.allows("before", ada, posts.get(1)!);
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
		expect(Role.has(root, "admin")).toBe(true);
		expect(Role.has(root, "editor")).toBe(false);
		expect(Role.has(ada, "admin")).toBe(false);
		// A user row without the column has no Role.
		expect(Role.has({ id: 1 }, "admin")).toBe(false);
	});

	it("types Roles from Register", () => {
		expectTypeOf<Role>().toEqualTypeOf<"admin" | "editor">();
		// @ts-expect-error: `owner` is not a registered Role
		void Role.has(root, "owner");
	});
});
