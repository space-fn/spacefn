// Browser exceptions, App side: when the App uses Observe, its Pages report
// uncaught errors to the App, which forwards them, with its token, to the
// Observe App's `client`-tagged Endpoint. The browser never holds the token.
import { Config, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { readWith } from "../http/body.ts";
import type { Resource } from "../resource.ts";
import { INFRA } from "../resource.ts";
import { clientAddress, rateLimit, RateLimiter } from "../services/rate-limiter.ts";

/** Where a Page posts its uncaught errors, on its own App. */
export const CLIENT_ERRORS_PATH = "/__space/client-errors";

/** At most this many reports per page load, so a loop cannot flood Observe. */
const PER_PAGE = 10;

/** The route takes anyone's reports, so it caps their size and how many one address sends. */
const MAX_BYTES = 64 * 1024;
const PER_ADDRESS = { limit: 30, window: "1 minute" } as const;

/** Whether the client's address is past {@link PER_ADDRESS}; without a RateLimiter, never. */
const overLimit = Effect.gen(function* () {
	const limiter = yield* Effect.serviceOption(RateLimiter);
	if (Option.isNone(limiter)) return false;
	const key = `client-errors:${yield* clientAddress}`;
	return yield* rateLimit(key, PER_ADDRESS).pipe(
		Effect.provideService(RateLimiter, limiter.value),
		Effect.as(false),
		Effect.catchTag("TooManyRequests", () => Effect.succeed(true)),
		Effect.catchTag("RateLimiterError", () => Effect.succeed(false)),
	);
});

/** Reports `error` and `unhandledrejection` with `sendBeacon`, which survives navigation. */
export const clientErrorsScript = `<script>(()=>{let n=0;const s=e=>{if(n++>=${PER_PAGE})return;try{navigator.sendBeacon(${JSON.stringify(CLIENT_ERRORS_PATH)},JSON.stringify({type:(e&&e.name)||"Error",message:String(e&&e.message!==undefined?e.message:e),stack:(e&&e.stack)||null,url:location.href}))}catch{}};addEventListener("error",v=>s(v.error||{message:v.message}));addEventListener("unhandledrejection",v=>s(v.reason))})()</script>`;

const observeOf = (resources: readonly Resource[]) =>
	resources
		.map((r) => r[INFRA] as { readonly kind: string; readonly token?: { readonly name: string } })
		.find((info) => info.kind === "observe");

const optional = (name: string) =>
	Effect.orDie(Effect.map(Config.String(name).pipe(Config.option), Option.getOrUndefined));

const clip = (value: unknown, max: number) =>
	typeof value === "string" ? value.slice(0, max) : null;

/**
 * The route that forwards a Page's errors to Observe, and the script that
 * sends them, when `resources` lists Observe; else `undefined`.
 */
export const clientErrors = (manifest: {
	readonly name: string;
	readonly resources?: readonly Resource[] | undefined;
}) => {
	const observe = observeOf(manifest.resources ?? []);
	if (!observe) return undefined;
	const forward = Effect.gen(function* () {
		const url = yield* optional("SPACE_OBSERVE_URL");
		if (!url) return HttpServerResponse.empty({ status: 204 });
		if (yield* overLimit) return HttpServerResponse.empty({ status: 429 });
		const token = yield* optional(observe.token?.name ?? "OBSERVE_TOKEN");
		const body = yield* readWith(MAX_BYTES, (request) => request.text(), "JSON").pipe(
			Effect.flatMap((text) => Effect.try(() => JSON.parse(text) as Record<string, unknown>)),
			Effect.orElseSucceed(() => undefined),
		);
		if (!body || typeof body.message !== "string") return HttpServerResponse.empty({ status: 400 });
		const exception = {
			app: manifest.name,
			type: clip(body.type, 200) || "Error",
			message: clip(body.message, 2000) ?? "",
			stack: clip(body.stack, 8000),
			url: clip(body.url, 2000) ?? "",
			time: Date.now(),
		};
		yield* Effect.tryPromise(() =>
			fetch(`${url.replace(/\/$/, "")}/v1/client`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					...(token ? { authorization: `Bearer ${token}` } : {}),
				},
				body: JSON.stringify(exception),
			}),
		).pipe(Effect.ignore);
		return HttpServerResponse.empty({ status: 204 });
	});
	return {
		script: clientErrorsScript,
		routes: Layer.effectDiscard(
			Effect.flatMap(HttpRouter.HttpRouter, (router) =>
				router.add("POST", CLIENT_ERRORS_PATH, forward),
			),
		),
	};
};
