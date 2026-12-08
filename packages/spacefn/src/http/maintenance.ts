// Maintenance mode: `space down` stores `space:down` on each App's Kv, and
// every request but spacefn's own answers 503 until `space up` deletes it.
import { Clock, Duration, Effect, Option, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { SignedToken } from "../auth/signed-token.ts";
import { ServiceUnavailable } from "../errors.ts";
import { Key } from "../services/crypt.ts";
import { Kv } from "../services/kv.ts";
import { RPC_PATH } from "../ui/api.ts";
import { middleware } from "./middleware.ts";

/** Where `space down` keeps the App's downtime, on its Kv. */
export const DOWN_KEY = "space:down";

/** The cookie that lets one browser past the 503, set by `?secret=`. */
export const BYPASS_COOKIE = "space_bypass";

/** spacefn's own paths stay up: icons, Lang files, the client error log. API calls don't. */
const OWN_PATHS = "/__space/";

/** A downtime, as `space down` stores it. */
export const Down = Schema.Struct({
	/** When it started, epoch ms: a bypass cookie holds for this downtime only. */
	since: Schema.Number,
	/** `Retry-After`, in seconds. */
	retry: Schema.optional(Schema.Number),
	/** What `?secret=` takes to set the bypass cookie. */
	secret: Schema.optional(Schema.String),
});
export type Down = typeof Down.Type;

const decodeDown = Schema.decodeUnknownOption(Schema.fromJsonString(Down));

const Bypass = SignedToken.make("space-maintenance-bypass", {
	subject: Schema.String,
	ttl: "1 day",
});

/** Takes the App down (`down` given) or brings it back up, on its Kv. */
export const setDown = (down: Omit<Down, "since"> | undefined) =>
	down === undefined
		? Kv.delete(DOWN_KEY)
		: Effect.flatMap(Clock.currentTimeMillis, (since) =>
				Kv.set(DOWN_KEY, JSON.stringify({ since, ...down } satisfies Down)),
			);

/** The App's downtime, `None` when it's up or has no Kv. A Kv that fails counts as up. */
const currentDown = Effect.gen(function* () {
	const kv = yield* Effect.serviceOption(Kv);
	if (Option.isNone(kv)) return Option.none<Down>();
	const stored = yield* kv.value
		.get(DOWN_KEY)
		.pipe(
			Effect.catch((error) =>
				Effect.as(
					Effect.logWarning("Couldn't read space:down from the Kv; serving as up", error),
					Option.none<string>(),
				),
			),
		);
	return Option.flatMap(stored, decodeDown);
});

/**
 * While the App is down, answers 503 with `Retry-After`: the App's `_503` or
 * the Kit's page to a browser, JSON to everyone else. `?secret=` with the
 * downtime's secret sets a cookie, signed with `APP_KEY`, that lets that
 * browser through until `space up`.
 */
export const maintenance = middleware((next) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const url = new URL(request.url, "http://app");
		if (url.pathname.startsWith(OWN_PATHS) && url.pathname !== RPC_PATH) return yield* next;
		const found = yield* currentDown;
		if (Option.isNone(found)) return yield* next;
		const down = found.value;
		const key = Option.getOrUndefined(yield* Effect.serviceOption(Key));
		const cookie = request.cookies[BYPASS_COOKIE];
		if (key && cookie) {
			const claims = yield* Effect.option(Bypass.verify(cookie));
			if (Option.isSome(claims) && claims.value.subject === String(down.since)) return yield* next;
		}
		const secret = url.searchParams.get("secret");
		if (down.secret !== undefined && secret === down.secret) {
			// Without APP_KEY there's nothing to sign the cookie with: this request goes through alone.
			if (!key) return yield* next;
			url.searchParams.delete("secret");
			const token = yield* Bypass.issue(String(down.since));
			return HttpServerResponse.setCookieUnsafe(
				HttpServerResponse.redirect(`${url.pathname}${url.search}`, { status: 302 }),
				BYPASS_COOKIE,
				token,
				{
					path: "/",
					httpOnly: true,
					// Browsers take a Secure cookie from http://localhost too.
					secure: true,
					sameSite: "lax",
					maxAge: Duration.days(1),
				},
			);
		}
		return yield* new ServiceUnavailable(
			down.retry === undefined ? {} : { retryAfterSeconds: down.retry },
		);
	}),
);
