/**
 * `GET /up`, the App's health check. It answers 200 while the App serves
 * requests. `GET /up?deep` also pings each Resource the App started with
 * (each database with `select 1`, each bucket by listing a key) and answers
 * 503 when one fails. No middleware runs around it, so a load balancer needs
 * no session or sign-in to ask; so that anyone asking can't load the
 * Resources, the pings run at most once every few seconds, and requests in
 * between get the last answer. Anyone can ask, so a deployed App answers with
 * the status alone: which Resource is down is in its log, and in the answer
 * only under `space dev`.
 */
import { Context, Duration, Effect, Option, Predicate } from "effect";
import { HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { unsafe } from "../db/connection.ts";
import { connectionOf } from "../db/database.ts";
import type { ManifestDb, Unchecked } from "../manifest.ts";
import { INFRA, type Resource } from "../resource.ts";

export const UP_PATH = "/up";

/** How long one Resource may take to answer before it counts as down. */
const PING_TIMEOUT = Duration.seconds(5);

/** How long a `?deep` answer is reused: the most often the Resources are pinged. */
export const DEEP_TTL = Duration.seconds(5);

interface Ping {
	readonly key: string;
	readonly ping: Effect.Effect<unknown, unknown>;
}

/** The pings of the Resources in `context`: those the App started, not a `manual` database. */
export const pingsOf = (
	manifest: {
		readonly db?: readonly Unchecked<ManifestDb>[] | undefined;
		readonly resources?: readonly Resource[] | undefined;
	},
	context: Context.Context<any>,
): readonly Ping[] => {
	const pings: Ping[] = [];
	for (const entry of manifest.db ?? []) {
		const Database = (entry.module as { readonly default?: unknown }).default;
		if (
			entry.open === "manual" ||
			(!Predicate.isObject(Database) && !Predicate.isFunction(Database))
		)
			continue;
		const db = Context.getOption(context, Database as unknown as Context.Key<any, object>);
		if (Option.isSome(db))
			pings.push({
				key: `database:${entry.name}`,
				ping: Effect.suspend(() => unsafe(connectionOf(db.value), { sql: "select 1" })),
			});
	}
	for (const resource of manifest.resources ?? []) {
		if (resource[INFRA].kind !== "bucket") continue;
		const bucket = Context.getOption(
			context,
			resource as unknown as Context.Key<
				any,
				{ readonly list: (o: object) => Effect.Effect<unknown, unknown> }
			>,
		);
		if (Option.isSome(bucket))
			pings.push({ key: resource[INFRA].key, ping: bucket.value.list({ limit: 1 }) });
	}
	return pings;
};

const check = ({ key, ping }: Ping) =>
	ping.pipe(
		Effect.timeout(PING_TIMEOUT),
		Effect.as("up" as const),
		Effect.catchCause((cause) =>
			Effect.logWarning(`Health: ${key} is down`, cause).pipe(Effect.as("down" as const)),
		),
		Effect.map((status) => [key, status] as const),
	);

/**
 * The `/up` route: `{ status: "up" }`, which `?deep` makes "down" when a Resource is. With
 * `names`, each Resource's status is beside it.
 */
export const healthRoute = (pings: readonly Ping[], options: { readonly names?: boolean } = {}) =>
	Effect.gen(function* () {
		const router = yield* HttpRouter.HttpRouter;
		// One run at a time, shared by the requests that ask meanwhile.
		const deep = yield* Effect.cachedWithTTL(
			Effect.map(Effect.all(pings.map(check), { concurrency: "unbounded" }), Object.fromEntries),
			DEEP_TTL,
		);
		yield* router.add(
			"GET",
			UP_PATH,
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest;
				if (!new URL(request.url, "http://localhost").searchParams.has("deep"))
					return HttpServerResponse.jsonUnsafe({ status: "up" });
				const checks: Record<string, "up" | "down"> = yield* deep;
				const up = Object.values(checks).every((status) => status === "up");
				return HttpServerResponse.jsonUnsafe(
					{ status: up ? "up" : "down", ...(options.names ? { checks } : {}) },
					{ status: up ? 200 : 503 },
				);
			}).pipe(
				Effect.map((response) =>
					HttpServerResponse.setHeader(response, "cache-control", "no-store"),
				),
				// Asked every few seconds by the load balancer: logging each would bury the rest.
				HttpMiddleware.withLoggerDisabled,
			),
		);
	});
