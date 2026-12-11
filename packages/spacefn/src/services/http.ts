/**
 * Outgoing HTTP: `Http.client` wraps the Platform's `HttpClient` with a
 * circuit breaker per host, and `Http.fake` stands in for the network in
 * `testApp`, recording what the App sent.
 */
import { Context, Effect, Exit, Layer, Metric, Option, Schedule, type Scope } from "effect";
import {
	FetchHttpClient,
	HttpClient,
	HttpClientError,
	HttpClientResponse,
	type HttpClientRequest,
} from "effect/http";
import { CircuitBreaker } from "effect/persistence";

import type { DurationInput } from "../duration.ts";
import { SpaceError } from "../http/errors.ts";

/** What a fake answers: a Response, or a function of the request. */
export type FakeAnswer = Response | ((request: Request) => Response | Promise<Response>);

/** A request the App sent through a fake, as `assertSent` sees it. */
export interface SentRequest {
	readonly method: string;
	readonly url: URL;
	readonly headers: Headers;
	/** The body as text, `""` when it had none. */
	readonly body: string;
	/** The body read as JSON, or `undefined` when it isn't JSON. */
	readonly json: unknown;
}

/**
 * The network as a test sees it: each pattern, `"host/path"` with `*` for
 * any run of characters and an optional method (`"POST api.stripe.com/v1/*"`),
 * answers the requests it matches. A request that none matches fails the test.
 */
export interface HttpFake {
	readonly "~spacefn/HttpFake": true;
	/** The requests sent so far, in order. */
	readonly sent: () => readonly SentRequest[];
	/** Fails the test unless some request sent so far passes `predicate`. */
	readonly assertSent: (predicate: (request: SentRequest) => boolean) => void;
	/** The fake as a `fetch`, for code that calls one directly. */
	readonly fetch: typeof globalThis.fetch;
}

/**
 * The fake `testApp` was given, read by the memory Platform's `HttpClient`.
 * `testApp` always gives one: without the option, a fake that answers nothing.
 */
export class TestHttp extends Context.Service<TestHttp, HttpFake>()("spacefn/TestHttp") {}

const patternRegex = (pattern: string) => {
	const [first = "", rest] = pattern.trim().split(/\s+/, 2);
	const method = rest === undefined ? undefined : first.toUpperCase();
	const target = rest ?? first;
	const escaped = target
		.replace(/^https?:\/\//, "")
		.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
		.replace(/\*/g, ".*");
	return { method, regex: new RegExp(`^${escaped}$`) };
};

const unmatched = (method: string, url: URL, patterns: readonly string[]) =>
	new SpaceError({
		code: "HTTP_FAKE",
		message: `No fake answers ${method} ${url.host}${url.pathname}`,
		hint:
			patterns.length === 0
				? 'Pass the request\'s answer to testApp: http: Http.fake({ "host/path*": Http.json(...) }). For a test that means to reach the network, pass http: Http.real().'
				: `The fakes are: ${patterns.join(", ")}. Add one that matches, with * for any characters.`,
	});

/**
 * Fakes the network for `testApp(App, { http: Http.fake({...}) })`: the
 * first pattern that matches a request answers it.
 *
 * ```ts
 * const app = yield* testApp(Shops, {
 * 	http: Http.fake({ "api.stripe.com/v1/charges*": Http.json({ id: "ch_1" }) }),
 * });
 * app.http.assertSent((request) => request.url.pathname === "/v1/charges");
 * ```
 */
export const fake = (routes: Readonly<Record<string, FakeAnswer>>): HttpFake => {
	const sent: SentRequest[] = [];
	const table = Object.entries(routes).map(([pattern, answer]) => ({
		...patternRegex(pattern),
		answer,
	}));
	const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		sent.push(await record(request));
		const route = table.find(
			({ method, regex }) =>
				(method === undefined || method === request.method) &&
				regex.test(`${url.host}${url.pathname}${url.search}`),
		);
		if (!route) throw unmatched(request.method, url, Object.keys(routes));
		const answer = typeof route.answer === "function" ? await route.answer(request) : route.answer;
		// A Response's body reads once; each request gets its own copy.
		return answer.clone();
	}) as typeof globalThis.fetch;
	return { ...make(sent), fetch };
};

const make = (sent: SentRequest[]): Omit<HttpFake, "fetch"> => ({
	"~spacefn/HttpFake": true,
	sent: () => [...sent],
	assertSent: (predicate) => {
		if (sent.some(predicate)) return;
		throw new SpaceError({
			code: "HTTP_FAKE",
			message:
				sent.length === 0
					? "No request was sent"
					: `No request sent matches. Sent: ${sent.map((r) => `${r.method} ${r.url.href}`).join(", ")}`,
			hint: "Check the request's method, URL and body in the predicate.",
		});
	},
});

const record = async (request: Request): Promise<SentRequest> => {
	const body = await request.clone().text();
	let json: unknown;
	try {
		json = body === "" ? undefined : JSON.parse(body);
	} catch {
		json = undefined;
	}
	return {
		method: request.method,
		url: new URL(request.url),
		headers: new Headers(request.headers),
		body,
		json,
	};
};

/**
 * The real network for `testApp(App, { http: Http.real() })`: each request is
 * sent, and recorded for `assertSent`. Without it a test's stray request fails
 * the test instead of reaching a real service.
 */
export const real = (): HttpFake => {
	const sent: SentRequest[] = [];
	const fake = make(sent);
	return {
		...fake,
		fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
			const request = new Request(input, init);
			sent.push(await record(request));
			return globalThis.fetch(request);
		}) as typeof globalThis.fetch,
	};
};

/** A JSON answer for a fake: `Http.json({ id: "ch_1" }, { status: 201 })`. */
export const json = (body: unknown, init: ResponseInit = {}): Response => Response.json(body, init);

/** A text answer for a fake. */
export const text = (body: string, init: ResponseInit = {}): Response => new Response(body, init);

/** An empty answer with `status`, e.g. `Http.status(503)` for an outage. */
export const status = (code: number): Response => new Response(null, { status: code });

/**
 * The Platform's `HttpClient` in tests: the fake's answers when `testApp` was
 * given one, a request no fake matches failing the test, else real fetch.
 */
export const testClientLayer: Layer.Layer<HttpClient.HttpClient> = Layer.effect(
	HttpClient.HttpClient,
	Effect.gen(function* () {
		const real = yield* HttpClient.HttpClient;
		const fake = yield* Effect.serviceOption(TestHttp);
		if (Option.isNone(fake)) return real;
		const { fetch } = fake.value;
		return HttpClient.make((request, url, signal) =>
			Effect.tryPromise({
				try: () =>
					fetch(url, {
						method: request.method,
						headers: request.headers as Record<string, string>,
						body: bodyOf(request),
						signal,
					}),
				catch: (cause) => cause,
			}).pipe(
				Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
				// An unmatched request is a test failure, not an error the App could handle.
				Effect.catch((cause) =>
					cause instanceof SpaceError
						? Effect.die(cause)
						: Effect.fail(
								new HttpClientError.HttpClientError({
									reason: new HttpClientError.TransportError({ request, cause }),
								}),
							),
				),
			),
		);
	}),
).pipe(Layer.provide(FetchHttpClient.layer));

const bodyOf = (request: HttpClientRequest.HttpClientRequest): BodyInit | null => {
	const body = request.body;
	switch (body._tag) {
		case "Uint8Array":
			return body.body as Uint8Array<ArrayBuffer>;
		case "Raw":
			return body.body as BodyInit;
		case "FormData":
			return body.formData;
		default:
			return null;
	}
};

/** A breaker's state, as the `http.breaker.state` gauge reports it. */
export const BREAKER_STATE = { Closed: 0, HalfOpen: 1, Open: 2 } as const;

/** `http.breaker.state{host}`: 0 closed, 1 half-open, 2 open. */
export const breakerState = Metric.gauge("http.breaker.state", {
	description: "An Http.client circuit breaker's state per host: 0 closed, 1 half-open, 2 open",
});

export interface BreakerOptions {
	/** Consecutive failed calls to one host that open its circuit. */
	readonly failures: number;
	/** How long the circuit stays open before a call may probe the host again. */
	readonly reset: DurationInput;
}

/** How long `Http.client` and `MailDriver.resend` wait for a response's headers, unless told otherwise. */
export const DEFAULT_TIMEOUT: DurationInput = "30 seconds";

export interface ClientOptions {
	/**
	 * How long a request may wait for the response's headers before it fails
	 * with a `TransportError`: 30 seconds by default, `false` for no limit.
	 * Reading a streamed body afterwards is not timed.
	 */
	readonly timeout?: DurationInput | false;
	/**
	 * How often a request is sent again after a 408, 429 or 5xx answer, a
	 * timeout or a network error, waiting 250 ms, then twice as long each time.
	 * 0 by default: a request the server did act on is sent twice by a retry, so
	 * turn it on for calls that are safe to repeat.
	 */
	readonly retries?: number;
	/**
	 * A circuit per host: a 5xx answer or no answer counts as a failure. Its
	 * state lives in the process or isolate, and there is one circuit and one
	 * metric series per host, so don't use one client for hosts users choose.
	 */
	readonly breaker?: BreakerOptions;
}

const isServerError = (exit: Exit.Exit<HttpClientResponse.HttpClientResponse, unknown>) =>
	Exit.isFailure(exit) || exit.value.status >= 500;

/**
 * The Platform's `HttpClient` with a timeout (30 seconds unless `timeout`
 * says otherwise), and a circuit breaker per host when asked:
 * after `failures` failed calls in a row the host's calls fail at once,
 * without a request, until `reset` has passed and one call probes it.
 *
 * ```ts
 * const client = yield* Http.client({ breaker: { failures: 5, reset: "30 seconds" } });
 * const response = yield* client.get("https://api.stripe.com/v1/charges");
 * ```
 *
 * The breaker's state is the `http.breaker.state` gauge, with a `host` attribute.
 */
export const client = (
	options: ClientOptions = {},
): Effect.Effect<HttpClient.HttpClient, never, HttpClient.HttpClient | Scope.Scope> =>
	Effect.gen(function* () {
		const platform = yield* HttpClient.HttpClient;
		const timeout = options.timeout ?? DEFAULT_TIMEOUT;
		// Inside the breaker, so a host that stops answering opens its circuit.
		const timed = timeout === false ? platform : HttpClient.timeout(platform, timeout);
		// Outside the timeout, so each try has it; inside the breaker, so a call
		// that failed every try counts once.
		const retries = options.retries ?? 0;
		const base =
			retries > 0
				? HttpClient.retryTransient(timed, {
						times: retries,
						schedule: Schedule.exponential("250 millis"),
					})
				: timed;
		if (!options.breaker) return base;
		const breaker = yield* CircuitBreaker.make({
			tripPolicy: CircuitBreaker.consecutive(options.breaker.failures),
			openDuration: options.breaker.reset,
		}).pipe(Effect.provide(CircuitBreaker.layerStoreMemory()));
		const report = (host: string) =>
			breaker.state(host).pipe(
				Effect.flatMap((state) =>
					Metric.update(Metric.withAttributes(breakerState, { host }), BREAKER_STATE[state._tag]),
				),
				Effect.ignore,
			);
		return HttpClient.transform(base, (effect, request) => {
			const host = hostOf(request.url);
			return effect.pipe(
				breaker.execute({
					key: host,
					classify: (exit) =>
						isServerError(exit) ? CircuitBreaker.failure() : CircuitBreaker.success,
				}),
				Effect.catchIf(
					(error): error is CircuitBreaker.CircuitBreakerError =>
						error instanceof CircuitBreaker.CircuitBreakerError,
					(cause) =>
						Effect.fail(
							new HttpClientError.HttpClientError({
								reason: new HttpClientError.TransportError({
									request,
									cause,
									description: `The circuit for ${host} is open`,
								}),
							}),
						),
				),
				Effect.ensuring(report(host)),
			);
		});
	});

const hostOf = (url: string) => {
	try {
		return new URL(url).host;
	} catch {
		return url;
	}
};

/**
 * Outgoing HTTP: `Http.client` for a client with a circuit breaker per host,
 * and `Http.fake` with `Http.json`, `Http.text` and `Http.status` for tests.
 */
export const Http = { client, fake, real, json, text, status } as const;
