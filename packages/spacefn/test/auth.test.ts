import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import { ApiToken } from "../src/auth/api-token.ts";
import { Auth, type SessionPolicy } from "../src/auth/auth.ts";
import { database } from "../src/db/database.ts";
import * as Model from "../src/db/model/index.ts";
import { sqlFor } from "../src/db/model/query.ts";
import { authenticated } from "../src/http/access.ts";
import { Api, type HandlerContext } from "../src/http/api.ts";
import { Endpoint } from "../src/http/route.ts";
import { memoryDatabase } from "../src/testing/index.ts";
import type { User as AnyUser } from "../src/ui/access.ts";
import { RPC_PATH } from "../src/ui/api.ts";
import { Command } from "../src/ui/define.ts";
import { serve } from "./serve.ts";

declare module "../src/ui/access.ts" {
	interface Register {
		abilities: "orders:read" | "orders:write";
	}
}

const migrations = [
	{
		id: "2026_01_01_000000_create_users",
		sql: `CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL);
CREATE TABLE personal_access_tokens (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE, name TEXT NOT NULL, abilities TEXT NOT NULL, expires_at INTEGER, last_used_at INTEGER);`,
	},
] as const;

interface Tables {
	users: { id: "bigInteger"; email: "string"; name: "string" };
}

class UserDb extends database<UserDb, {}>()({ name: "users", migrations, queries: {} }) {
	declare readonly "~spacefn/tables": Tables;
}

class User extends Model.Class<User>("User")(
	{ id: Model.Id, email: Schema.String, name: Schema.String },
	{ table: "users", db: UserDb },
) {}

const at = (path: `/${string}`, endpoint: Endpoint | readonly Endpoint[]) => ({
	path,
	params: [],
	file: `app/routes${path}.ts`,
	module: { default: endpoint },
});

const SignIn = Command.make("SignIn", { payload: { email: Schema.String }, access: "anyone" });
const Rename = Command.make("Rename", {
	payload: { name: Schema.String },
	access: {
		authenticated: ({ user, payload }) => Effect.succeed(payload.name !== (user as User).name),
	},
});
const shared = { SignIn, Rename };

const server = Api.handle({
	SignIn: ({ email }: { readonly email: string }) =>
		Effect.gen(function* () {
			const user = yield* User.query().where(User.columns.email.eq(email)).firstOrFail();
			yield* Auth.login(user);
		}),
	Rename: ({ name }: { readonly name: string }, { user }: { readonly user: unknown }) =>
		Effect.asVoid((user as User).update({ name })),
});

const makeApp = (policy: SessionPolicy = {}) =>
	serve(
		{
			routes: [
				at(
					"/sign-in",
					Endpoint.post({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							const user = yield* User.create({ email: "ada@example.com", name: "Ada" });
							yield* Auth.login(user);
							// The rest of the request sees the new user.
							return { name: ((yield* Auth.user) as User).name };
						}),
					),
				),
				at(
					"/me",
					Endpoint.get({ access: "authenticated" }).handle(({ user }) =>
						Effect.succeed({ name: (user as User).name }),
					),
				),
				at(
					"/sign-out",
					Endpoint.post({ access: "anyone" }).handle(() => Effect.as(Auth.logout, { ok: true })),
				),
				at(
					"/sessions",
					Endpoint.get({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							const sql = yield* sqlFor(User);
							const rows = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM sessions`;
							return rows[0]!.n;
						}),
					),
				),
				at("/admin/stats", [
					Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed({ ok: true })),
					Endpoint.post({ access: "anyone" }).handle(() => Effect.succeed({ ok: true })),
				]),
				at(
					"/sign-out-everywhere",
					Endpoint.post({ access: "authenticated" }).handle(({ user }) =>
						Effect.as(Auth.logoutAll(user), { ok: true }),
					),
				),
				at(
					"/tokens",
					Endpoint.post({ access: "authenticated" }).handle(({ user }) =>
						Effect.map(
							ApiToken.issue({ user, abilities: ["orders:read"], name: "CI" }),
							(token) => ({
								token,
							}),
						),
					),
				),
				at(
					"/tokens/all",
					Endpoint.post({ access: "authenticated" }).handle(({ user }) =>
						Effect.map(ApiToken.issue({ user, abilities: ["*"] }), (token) => ({ token })),
					),
				),
				at(
					"/tokens/lasting",
					Endpoint.post({
						access: "authenticated",
						query: Schema.Struct({ for: Schema.optional(Schema.String) }),
					}).handle(({ user, query }) =>
						Effect.map(
							ApiToken.issue({
								user,
								abilities: ["*"],
								name: query.for ?? "forever",
								...(query.for ? { expiresIn: query.for as never } : {}),
							}),
							(token) => ({ token }),
						),
					),
				),
				at(
					"/reset",
					Endpoint.post({ access: "authenticated" }).handle(({ user }) =>
						Effect.as(Auth.logoutAll(user, { tokens: true }), { ok: true }),
					),
				),
				at("/orders", [
					Endpoint.get({ access: ApiToken.can("orders:read") }).handle(({ user }) =>
						Effect.succeed({ orders: [], for: (user as User).name }),
					),
					Endpoint.post({ access: ApiToken.can("orders:write") }).handle(() =>
						Effect.succeed({ ok: true }),
					),
				]),
				at(
					"/revoke",
					Endpoint.post({ access: "authenticated" }).handle(({ user }) =>
						Effect.as(ApiToken.revokeAll(user), { ok: true }),
					),
				),
				at("/tokens/mine", [
					Endpoint.get({ access: "authenticated" }).handle(({ user }) => ApiToken.list(user)),
					Endpoint.post({ access: "authenticated" }).handle(({ user }) =>
						Effect.gen(function* () {
							const short = yield* ApiToken.issue({
								user,
								abilities: ["*"],
								expiresIn: "0 millis",
							});
							return { short };
						}),
					),
					Endpoint.delete({
						access: "authenticated",
						query: Schema.Struct({ id: Schema.String }),
					}).handle(({ user, query }) => Effect.as(ApiToken.revoke(user, query.id), { ok: true })),
				]),
				at(
					"/sweep",
					Endpoint.post({ access: "anyone" }).handle(() =>
						Effect.as(Auth.deleteExpiredSessions, { ok: true }),
					),
				),
			],
			api: [{ file: "app/api.server.ts", shared, server: { default: server } }],
			middleware: [
				{
					folder: "app/routes/admin",
					file: "app/routes/admin/_middleware.ts",
					module: { default: authenticated },
				},
			],
		},
		Auth.session({ user: User, secure: false, policy, tokens: true }).pipe(
			Layer.provideMerge(UserDb.layer(memoryDatabase(UserDb.definition.migrations))),
		),
	);

const cookieOf = (response: Response) => {
	const header = response.headers.get("set-cookie") ?? "";
	return header.split(";")[0]!;
};

const rpc = (app: ReturnType<typeof makeApp>, tag: string, payload: unknown, cookie = "") =>
	app.fetch(RPC_PATH, {
		method: "POST",
		headers: { origin: "http://app.test", "content-type": "application/ndjson", cookie },
		body: `${JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] })}\n`,
	});

describe("Auth.session", () => {
	it("signs a user in with a cookie, reads them back, and signs them out", async () => {
		await using app = makeApp();
		expect((await app.fetch("/me")).status).toBe(401);

		const signIn = await app.fetch("/sign-in", { method: "POST" });
		expect(await signIn.json()).toEqual({ name: "Ada" });
		const header = signIn.headers.get("set-cookie") ?? "";
		expect(header).toMatch(/^session=[\w-]{43};/);
		expect(header).toContain("HttpOnly");
		expect(header).toContain("SameSite=Lax");
		const cookie = cookieOf(signIn);

		const me = await app.fetch("/me", { headers: { cookie } });
		expect(await me.json()).toEqual({ name: "Ada" });

		const signOut = await app.fetch("/sign-out", { method: "POST", headers: { cookie } });
		expect(signOut.headers.get("set-cookie")).toMatch(/^session=;.*Max-Age=0/);
		expect((await app.fetch("/me", { headers: { cookie } })).status).toBe(401);
	});

	it("signs a user out of every session", async () => {
		await using app = makeApp();
		const first = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
		const second = cookieOf(await rpc(app, "SignIn", { email: "ada@example.com" }));
		expect(first).not.toBe(second);
		const out = await app.fetch("/sign-out-everywhere", {
			method: "POST",
			headers: { cookie: second },
		});
		expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
		expect((await app.fetch("/me", { headers: { cookie: first } })).status).toBe(401);
		expect((await app.fetch("/me", { headers: { cookie: second } })).status).toBe(401);
	});

	it("guards a folder with the authenticated middleware", async () => {
		await using app = makeApp();
		const visitor = await app.fetch("/admin/stats");
		expect(visitor.status).toBe(303);
		expect(visitor.headers.get("location")).toBe("/login?to=%2Fadmin%2Fstats");
		expect((await app.fetch("/admin/stats", { method: "POST" })).status).toBe(401);
		const cookie = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
		expect(await (await app.fetch("/admin/stats", { headers: { cookie } })).json()).toEqual({
			ok: true,
		});
	});

	it("ignores a cookie that isn't a session token", async () => {
		await using app = makeApp();
		expect((await app.fetch("/me", { headers: { cookie: "session=nope" } })).status).toBe(401);
	});

	it("lets a Command sign in over RPC, with the cookie on the RPC response", async () => {
		await using app = makeApp();
		const first = await app.fetch("/sign-in", { method: "POST" });
		await app.fetch("/sign-out", { method: "POST", headers: { cookie: cookieOf(first) } });

		const response = await rpc(app, "SignIn", { email: "ada@example.com" });
		expect(await response.text()).toContain('"Success"');
		const cookie = cookieOf(response);
		expect(cookie).toMatch(/^session=/);
		expect(await (await app.fetch("/me", { headers: { cookie } })).json()).toEqual({
			name: "Ada",
		});
	});

	it("runs an authenticated policy only for a signed-in user", async () => {
		await using app = makeApp();
		expect(await (await rpc(app, "Rename", { name: "Grace" })).text()).toContain("Unauthorized");
		const cookie = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
		expect(await (await rpc(app, "Rename", { name: "Ada" }, cookie)).text()).toContain("Forbidden");
		expect(await (await rpc(app, "Rename", { name: "Grace" }, cookie)).text()).toContain(
			'"Success"',
		);
		expect(await (await app.fetch("/me", { headers: { cookie } })).json()).toEqual({
			name: "Grace",
		});
	});

	it("ends a session after its idle timeout, and sweeps it", async () => {
		await using app = makeApp({ idle: "0 millis" });
		const cookie = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
		expect((await app.fetch("/me", { headers: { cookie } })).status).toBe(401);
		expect(await (await app.fetch("/sessions")).json()).toBe(1);
		await app.fetch("/sweep", { method: "POST" });
		expect(await (await app.fetch("/sessions")).json()).toBe(0);
	});

	it("accepts an API token as a bearer, with only its abilities", async () => {
		await using app = makeApp();
		const cookie = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
		const { token } = (await (
			await app.fetch("/tokens", { method: "POST", headers: { cookie } })
		).json()) as { token: string };
		expect(token).toMatch(/^[\w-]{43}$/);
		const bearer = { authorization: `Bearer ${token}` };

		expect(await (await app.fetch("/orders", { headers: bearer })).json()).toEqual({
			orders: [],
			for: "Ada",
		});
		expect((await app.fetch("/orders", { method: "POST", headers: bearer })).status).toBe(403);
		// A session may do everything; nobody may do nothing.
		expect((await app.fetch("/orders", { method: "POST", headers: { cookie } })).status).toBe(200);
		expect((await app.fetch("/orders")).status).toBe(401);
		expect((await app.fetch("/orders", { headers: { authorization: "Bearer nope" } })).status).toBe(
			401,
		);

		await app.fetch("/revoke", { method: "POST", headers: { cookie } });
		expect((await app.fetch("/orders", { headers: bearer })).status).toBe(401);
	});

	it("refuses a token that issues itself more abilities", async () => {
		await using app = makeApp();
		const cookie = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
		const mint = async (path: string, headers: Record<string, string>) => {
			const response = await app.fetch(path, { method: "POST", headers });
			return { status: response.status, body: (await response.json()) as { token?: string } };
		};
		const narrow = { authorization: `Bearer ${(await mint("/tokens", { cookie })).body.token}` };
		// It may issue what it may do itself, and nothing more.
		expect((await mint("/tokens", narrow)).status).toBe(200);
		expect((await mint("/tokens/all", narrow)).status).toBe(403);
		const wide = { authorization: `Bearer ${(await mint("/tokens/all", { cookie })).body.token}` };
		expect((await mint("/tokens", wide)).status).toBe(200);
	});

	it("never lets a token issue one that outlives it", async () => {
		await using app = makeApp();
		const cookie = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
		const mint = async (headers: Record<string, string>, lasting?: string) =>
			(
				(await (
					await app.fetch(`/tokens/lasting${lasting ? `?for=${lasting}` : ""}`, {
						method: "POST",
						headers,
					})
				).json()) as { token: string }
			).token;
		const expiries = async () =>
			Object.fromEntries(
				(
					(await (await app.fetch("/tokens/mine", { headers: { cookie } })).json()) as {
						name: string;
						expiresAt?: string;
					}[]
				).map((token) => [token.name, token.expiresAt ? Date.parse(token.expiresAt) : null]),
			);
		const now = Date.now();
		// A session gives a token what it asks for.
		await mint({ cookie });
		const hour = { authorization: `Bearer ${await mint({ cookie }, "1 hour")}` };
		const mine = (await expiries())["1 hour"]!;
		expect((await expiries())["forever"]).toBeNull();
		expect(mine).toBeGreaterThan(now + 59 * 60_000);
		expect(mine).toBeLessThan(now + 61 * 60_000);

		// A token's new tokens end when it does at the latest, or sooner if they ask.
		await app.fetch("/revoke", { method: "POST", headers: { cookie } });
		const again = { authorization: `Bearer ${await mint({ cookie }, "1 hour")}` };
		expect((await app.fetch("/orders", { headers: hour })).status).toBe(401);
		const cap = (await expiries())["1 hour"]!;
		await mint(again);
		await mint(again, "1 day");
		await mint(again, "1 minute");
		expect(await expiries()).toEqual({
			"1 day": cap,
			"1 hour": cap,
			"1 minute": expect.any(Number),
			forever: cap,
		});
		expect((await expiries())["1 minute"]).toBeLessThan(cap);
	});

	it("ends the user's API tokens with their sessions when asked to", async () => {
		const signedOut = async (path: string) => {
			await using app = makeApp();
			const cookie = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
			const { token } = (await (
				await app.fetch("/tokens", { method: "POST", headers: { cookie } })
			).json()) as { token: string };
			await app.fetch(path, { method: "POST", headers: { cookie } });
			expect((await app.fetch("/me", { headers: { cookie } })).status).toBe(401);
			return (await app.fetch("/orders", { headers: { authorization: `Bearer ${token}` } })).status;
		};
		expect(await signedOut("/sign-out-everywhere")).toBe(200);
		expect(await signedOut("/reset")).toBe(401);
	});

	it("lists a user's tokens, revokes one and sweeps the expired", async () => {
		await using app = makeApp();
		const cookie = cookieOf(await app.fetch("/sign-in", { method: "POST" }));
		const mint = async (path: string) =>
			(await (await app.fetch(path, { method: "POST", headers: { cookie } })).json()) as {
				token: string;
			};
		const ci = (await mint("/tokens")).token;
		const all = (await mint("/tokens/all")).token;
		await mint("/tokens/mine");
		const list = async () =>
			(await (await app.fetch("/tokens/mine", { headers: { cookie } })).json()) as {
				id: string;
				name: string;
				abilities: string[];
			}[];
		const before = await list();
		expect(before.map((token) => [token.name, token.abilities])).toEqual([
			["CI", ["orders:read"]],
			["api", ["*"]],
			["api", ["*"]],
		]);
		// The id is the hash, never the token.
		expect(before.map((token) => token.id)).not.toContain(ci);

		await app.fetch(`/tokens/mine?id=${before[0]!.id}`, { method: "DELETE", headers: { cookie } });
		const status = async (token: string) =>
			(await app.fetch("/orders", { headers: { authorization: `Bearer ${token}` } })).status;
		expect([await status(ci), await status(all)]).toEqual([401, 200]);

		await app.fetch("/sweep", { method: "POST" });
		expect((await list()).map((token) => token.name)).toEqual(["api"]);
		expect(await status(all)).toBe(200);
	});

	it("types the handler's user by access", () => {
		type UserOf<S> = HandlerContext<S extends { readonly access: infer A } ? A : unknown>["user"];
		const Open = Command.make("Open", { access: "anyone" });
		const Closed = Command.make("Closed", { access: "authenticated" });
		expectTypeOf<UserOf<typeof Open>>().toEqualTypeOf<AnyUser | undefined>();
		expectTypeOf<UserOf<typeof Closed>>().toEqualTypeOf<AnyUser>();
		expectTypeOf<UserOf<typeof Rename>>().toEqualTypeOf<AnyUser>();
		Endpoint.get({ access: "authenticated" }).handle(({ user }) => {
			expectTypeOf(user).toEqualTypeOf<AnyUser>();
			return Effect.void;
		});
	});
});
