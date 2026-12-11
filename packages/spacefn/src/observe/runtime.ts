// Observe at runtime: its App's `observe(...)`, the receiver its routes call, and
// the gate in front of the dashboard. `spacefn/internal/observe`.
import { Config, Effect, Layer, Metric, Option, Redacted } from "effect";
import { HttpMiddleware, HttpServerRequest, HttpServerResponse } from "effect/http";

import { app, type AppOptions, type SpaceApp } from "../app.ts";
import { constantTimeEqual } from "../auth/encoding.ts";
import { secretToken } from "../auth/signed-token.ts";
import type { DbConnection } from "../db/connection.ts";
import { currentUser } from "../http/access.ts";
import { MiB, readWith } from "../http/body.ts";
import { SpaceError } from "../http/errors.ts";
import { middleware } from "../http/middleware.ts";
import { Schedule } from "../jobs/schedule.ts";
import type { SpaceManifest } from "../manifest.ts";
import { INFRA } from "../resource.ts";
import { addressOverLimit } from "../services/rate-limiter.ts";
import { clickhouseStore } from "./clickhouse.ts";
import { ObserveDb, observeConnection } from "./db.ts";
import { expire, ingest, recordClientException } from "./ingest.ts";
import { tryDecode, type ClientException } from "./otlp.ts";
import type { Observe, ObserveInfo } from "./resource.ts";
import { ObserveRuntime } from "./service.ts";
import { batchKey, sqliteStore, TelemetryStore } from "./store.ts";

export { ObserveDb } from "./db.ts";
export { TelemetryStore } from "./store.ts";
export { ObserveRuntime } from "./service.ts";
export * as Dashboard from "./dashboard.ts";
export { decodeLogs, decodeMetrics, decodeTraces, type ClientException } from "./otlp.ts";

const optional = (name: string) =>
	Effect.orDie(Effect.map(Config.String(name).pipe(Config.option), Option.getOrUndefined));

/** The variable that holds the token, for Apps and Observe. */
export const tokenVariable = (info: ObserveInfo) => info.token?.name ?? "OBSERVE_TOKEN";

/**
 * Observe's token. Outside `space dev` a missing one fails boot with
 * ENV_INVALID: without it Observe takes no telemetry and opens to no one.
 */
export const readToken = (manifest: SpaceManifest, info: ObserveInfo) =>
	Effect.gen(function* () {
		const name = tokenVariable(info);
		const token = yield* optional(name);
		if (token) return Redacted.make(token);
		if (manifest.dev) return undefined;
		return yield* new SpaceError({
			code: "ENV_INVALID",
			message: `Missing environment variable ${name}: Observe needs its token outside space dev.`,
			file: "infra/observe.ts",
			hint: "Make one with `openssl rand -hex 24` and set it in .env.<stage> (a Worker secret on Cloudflare, process env on Bun).",
		});
	});

/** Which store: SQLite in `space dev`, else ClickHouse when its URL is set, else Basin, else SQLite. */
const pickStore = (manifest: SpaceManifest, info: ObserveInfo, connection: DbConnection) =>
	Effect.gen(function* () {
		if (manifest.dev) return sqliteStore(connection);
		const url = yield* optional(info.store?.variable ?? "CLICKHOUSE_URL");
		if (url) return clickhouseStore(url, Math.max(1, Math.round(info.rawMs / 86_400_000)));
		if (manifest.platform === "cloudflare") {
			const { basinStore } = yield* Effect.promise(() => import("./basin.ts"));
			const store = yield* basinStore;
			if (store) return store;
		}
		return sqliteStore(connection);
	});

const runtimeLayer = (manifest: SpaceManifest, observe: Observe) =>
	Layer.effect(
		ObserveRuntime,
		Effect.gen(function* () {
			const info = observe[INFRA];
			const connection = observeConnection(yield* ObserveDb);
			const token = yield* readToken(manifest, info);
			return {
				info,
				access: observe.access,
				connection,
				store: yield* pickStore(manifest, info, connection),
				token,
				dev: manifest.dev === true,
				platform: manifest.platform ?? "bun",
			};
		}),
	);

const storeLayer = Layer.effect(
	TelemetryStore,
	Effect.map(ObserveRuntime, (runtime) => runtime.store),
);

/** Raw rows and rollups past their retention go every hour. */
export const expireOld = Effect.gen(function* () {
	const runtime = yield* ObserveRuntime;
	yield* expire(runtime.connection, runtime.store, runtime.info);
});

/**
 * The Observe App, in `app/observe/entry.ts` when it has `access` (codegen
 * writes one otherwise). `services` are your App's: the Platform's, its
 * Resources, and the `Auth` that `access` reads.
 *
 * ```ts
 * export default observe(manifest, Dashboard, {
 *   services: [platform(manifest), resources(manifest), Auth.session({ user: User })],
 * });
 * ```
 */
export const observe = <L extends Layer.Any = never>(
	manifest: SpaceManifest,
	dashboard: Observe,
	options: Omit<AppOptions, "services" | "jobs" | "schedule" | "listen"> & {
		readonly services?: readonly L[];
	} = {},
): SpaceApp =>
	app(manifest, {
		...options,
		services: [
			...((options.services ?? []) as readonly Layer.Any[]),
			runtimeLayer(manifest, dashboard),
			storeLayer,
		] as never,
		schedule: [Schedule.hourly().run(expireOld, { name: "Observe retention" })],
	});

/** Whether the request carries Observe's token, as a bearer or the dashboard's cookie. */
export const COOKIE = "space_observe";

export const digest = async (text: string) =>
	[...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");

/** How long the dashboard's cookie lasts, and what its signed token is for. */
const COOKIE_PURPOSE = "observe-dashboard";
const DashboardCookie = secretToken(COOKIE_PURPOSE, { ttl: "30 days" });

/** The cookie's signing key: from the token, so a new token ends every sign-in. */
const cookieKey = (token: Redacted.Redacted<string>) =>
	Effect.promise(() => digest(`${COOKIE_PURPOSE}:${Redacted.value(token)}`));

/** Whether two digests match, in constant time. */
const sameDigest = (a: string, b: string) =>
	constantTimeEqual(new TextEncoder().encode(a), new TextEncoder().encode(b));

/** Whether `given` is the token, comparing digests so timing tells nothing about it. */
const isToken = (given: string, token: Redacted.Redacted<string>) =>
	Effect.promise(async () => sameDigest(await digest(given), await digest(Redacted.value(token))));

const cookieOf = (header: string | undefined, name: string) =>
	header
		?.split(";")
		.map((part) => part.trim().split("="))
		.find(([key]) => key === name)?.[1];

/** Whether the request may send telemetry: its bearer is the token. Without one, only in `space dev`. */
export const mayReport = Effect.gen(function* () {
	const runtime = yield* ObserveRuntime;
	if (!runtime.token) return runtime.dev;
	const request = yield* HttpServerRequest.HttpServerRequest;
	const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
	return bearer !== undefined && (yield* isToken(bearer, runtime.token));
});

/** Whether the request may open the dashboard: the token's cookie, or `access` with the signed-in user. */
export const mayView = Effect.gen(function* () {
	const runtime = yield* ObserveRuntime;
	if (runtime.access) {
		const user = yield* currentUser;
		if (user === undefined) return "signin" as const;
		if (runtime.access === "authenticated") return "yes" as const;
		// Observe's entry provides what its Auth reads, so the Check's requirements are met.
		const check = runtime.access.authenticated({
			user,
			payload: undefined,
			params: undefined,
		}) as Effect.Effect<boolean, unknown>;
		return (yield* Effect.orDie(check)) ? ("yes" as const) : ("no" as const);
	}
	if (!runtime.token) return runtime.dev ? ("yes" as const) : ("no" as const);
	const request = yield* HttpServerRequest.HttpServerRequest;
	const cookie = cookieOf(request.headers.cookie, COOKIE);
	if (!cookie) return "signin" as const;
	return yield* DashboardCookie.verify(cookie, yield* cookieKey(runtime.token)).pipe(
		Effect.as("yes" as const),
		Effect.orElseSucceed(() => "signin" as const),
	);
});

const OPEN = /^\/(v1\/|login$|logout$|assets\/|favicon)/;

/** In front of the dashboard: OTLP and the sign-in page pass, the rest needs {@link mayView}. */
export const gate = middleware((next) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const path = new URL(request.url, "http://observe").pathname;
		if (OPEN.test(path)) return yield* next;
		const view = yield* mayView;
		if (view === "yes") return yield* next;
		const page = request.method === "GET" && (request.headers.accept ?? "").includes("text/html");
		const runtime = yield* ObserveRuntime;
		if (view === "signin" && page && !runtime.access)
			return HttpServerResponse.redirect(`/login?to=${encodeURIComponent(path)}`, { status: 303 });
		return HttpServerResponse.text(
			view === "signin" ? "Sign in to the App first." : "Observe is not open to you.",
			{ status: view === "signin" ? 401 : 403 },
		);
	}),
);

/**
 * Batches Observe took and then could not store. The App that sent one is told
 * it arrived, so it is not sent again: this is the only count of what was lost.
 */
export const droppedBatches = Metric.counter("observe.batches.dropped", {
	description: "OTLP batches Observe accepted and could not store",
});

/**
 * Receives one OTLP/HTTP JSON request: decode, then {@link ingest}. A batch
 * taken writes no request log line: Apps send one every few seconds (metrics
 * every 10 even when idle), which would bury the console. A refused one does.
 */
export const receive = <A>(
	decode: (body: any) => A,
	into: (rows: A) => Parameters<typeof ingest>[3],
) =>
	Effect.gen(function* () {
		if (!(yield* mayReport))
			return HttpServerResponse.jsonUnsafe({ error: "Unauthorized" }, { status: 401 });
		const body = yield* readWith(OTLP_LIMIT, (r) => r.json(), "OTLP");
		const rows = tryDecode(decode, body);
		if (rows === undefined)
			return HttpServerResponse.jsonUnsafe({ error: "BadRequest" }, { status: 400 });
		const runtime = yield* ObserveRuntime;
		// Known by the request, not the rows read from it: a retry repeats the one, not the other.
		const key = yield* batchKey(body);
		yield* ingest(runtime.connection, runtime.store, settingsOf(runtime), {
			...into(rows),
			key,
		}).pipe(
			Effect.catchCause((cause) =>
				Effect.andThen(
					Metric.update(droppedBatches, 1),
					Effect.logError("Observe could not store a batch", cause),
				),
			),
		);
		return yield* HttpMiddleware.withLoggerDisabled(
			Effect.succeed(HttpServerResponse.jsonUnsafe({ partialSuccess: {} })),
		);
	});

const settingsOf = (runtime: ObserveRuntime["Service"]) => ({
	sample: runtime.dev ? 1 : runtime.info.sample,
	slowMs: runtime.info.slowMs,
});

/** Largest OTLP batch and browser exception accepted. */
const OTLP_LIMIT = 8 * MiB;
const CLIENT_LIMIT = 64 * 1024;

/** One browser exception, which an App forwards from its Pages: the `client` Endpoint. */
export const receiveClient = Effect.gen(function* () {
	if (!(yield* mayReport))
		return HttpServerResponse.jsonUnsafe({ error: "Unauthorized" }, { status: 401 });
	const body = (yield* readWith(CLIENT_LIMIT, (r) => r.json(), "JSON")) as Partial<ClientException>;
	if (typeof body.app !== "string" || typeof body.message !== "string")
		return HttpServerResponse.jsonUnsafe({ error: "BadRequest" }, { status: 400 });
	const runtime = yield* ObserveRuntime;
	yield* recordClientException(runtime.connection, {
		app: body.app,
		type: typeof body.type === "string" ? body.type : "Error",
		message: body.message,
		stack: typeof body.stack === "string" ? body.stack : null,
		url: typeof body.url === "string" ? body.url : "",
		time: Date.now(),
	});
	return HttpServerResponse.empty({ status: 204 });
});

/**
 * Ends the sign-in in this browser: the cookie is cleared. The signed token in
 * it is not kept anywhere, so a copy of it works until it expires; a new
 * `OBSERVE_TOKEN` ends every sign-in at once.
 */
export const signOut = Effect.gen(function* () {
	const runtime = yield* ObserveRuntime;
	return HttpServerResponse.redirect("/login", {
		status: 303,
		headers: {
			"set-cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${runtime.dev ? "" : "; Secure"}`,
		},
	});
});

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * A path on this site to go back to, or `/`: never another origin. Visible ASCII only:
 * a browser drops a tab or line break from a URL, so `/\t/evil.test` is `//evil.test`.
 */
export const backTo = (to: string | undefined) =>
	to && /^\/(?![/\\])[\x21-\x7e]*$/.test(to) ? to : "/";

/** The token form, when Observe is opened with `token`: plain HTML, so it works before any script loads. */
export const signInPage = (input: { readonly to?: string | undefined; readonly wrong?: boolean }) =>
	HttpServerResponse.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Sign in · Observe</title>
<style>body{font:14px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0}form{display:grid;gap:.75rem;width:min(22rem,90vw)}h1{font-size:1.1rem;margin:0}input,button{font:inherit;padding:.5rem .6rem;border-radius:6px;border:1px solid #8886}button{cursor:pointer}p{margin:0;opacity:.75}[role=alert]{color:#d33;opacity:1}</style>
<form method="post" action="/login"><h1>Observe</h1><p>Paste the token in OBSERVE_TOKEN.</p>${input.wrong ? `<p role="alert">That token is not the one.</p>` : ""}<input type="hidden" name="to" value="${escape(backTo(input.to))}"><input type="password" name="token" aria-label="Token" autocomplete="current-password" autofocus required><button>Sign in</button></form></html>`);

/** Sign-in tries one address gets: guessing the token online stays slow. */
const SIGN_IN_TRIES = { limit: 10, window: "15 minutes" } as const;

/** Checks the token and, when it matches, keeps a signed token that expires in the dashboard's cookie. */
export const signIn = (input: { readonly token: string; readonly to?: string | undefined }) =>
	Effect.gen(function* () {
		const runtime = yield* ObserveRuntime;
		const to = backTo(input.to);
		if (yield* addressOverLimit("observe-sign-in", SIGN_IN_TRIES))
			return HttpServerResponse.text("Too many tries. Wait a few minutes and try again.", {
				status: 429,
			});
		if (!runtime.token || !(yield* isToken(input.token, runtime.token)))
			return HttpServerResponse.redirect(`/login?wrong=1&to=${encodeURIComponent(to)}`, {
				status: 303,
			});
		const request = yield* HttpServerRequest.HttpServerRequest;
		// Behind a proxy that ends TLS the request looks like http, so only `space dev` goes without Secure.
		const secure =
			!runtime.dev || new URL(request.originalUrl, "http://observe").protocol === "https:";
		const value = yield* DashboardCookie.issue("dashboard", yield* cookieKey(runtime.token));
		return HttpServerResponse.redirect(to, {
			status: 303,
			headers: {
				"set-cookie": `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${secure ? "; Secure" : ""}`,
			},
		});
	});
