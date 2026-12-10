/**
 * A web `Response` answered as it is, past Effect's HTTP handler, which
 * rebuilds what it answers. A Durable Object's WebSocket upgrade needs it:
 * its 101's `webSocket` is lost in a rebuilt response.
 */
import { HttpServerResponse } from "effect/http";

/** The header of the App's answer that names the response to send. Never sent to the client. */
export const FORWARD_HEADER = "x-space-forward";

/** How long a response waits for the Worker to send it. */
const CLAIM_MILLIS = 30_000;

/** Kept on `globalThis`, so the App and its Worker share it even when a bundle has two copies. */
const pending = ((globalThis as Record<symbol, Map<string, Response> | undefined>)[
	Symbol.for("spacefn/ForwardedResponses")
] ??= new Map());

/**
 * Answers a request with `response` exactly as it is: for an Endpoint that
 * hands a WebSocket upgrade to a Durable Object.
 *
 * ```ts
 * Endpoint.get({ access: "authenticated", params }).handle(({ params }) =>
 *   Effect.gen(function* () {
 *     const request = yield* HttpServerRequest.HttpServerRequest;
 *     const rooms = (yield* CloudflareEnv).DO_PAGE_ROOM as DurableObjectNamespace;
 *     const stub = rooms.get(rooms.idFromName(params.page));
 *     const upgrade = yield* HttpServerRequest.toWeb(request);
 *     return forward(yield* Effect.promise(() => stub.fetch(upgrade)));
 *   }),
 * );
 * ```
 */
export const forward = (response: Response): HttpServerResponse.HttpServerResponse => {
	const token = crypto.randomUUID();
	pending.set(token, response);
	// Answered anywhere but the Worker, as in a test, it's dropped.
	const timer = setTimeout(() => pending.delete(token), CLAIM_MILLIS);
	(timer as { unref?: () => void }).unref?.();
	return HttpServerResponse.empty({ status: 200, headers: { [FORWARD_HEADER]: token } });
};

/** @internal The response the App's answer forwards, taken once. The Worker calls it on every answer. */
export const claimForward = (response: Response): Response | undefined => {
	const token = response.headers.get(FORWARD_HEADER);
	if (token === null) return undefined;
	const forwarded = pending.get(token);
	pending.delete(token);
	return forwarded;
};
