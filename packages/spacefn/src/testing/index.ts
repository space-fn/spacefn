/**
 * Tests boot an App the way it runs: `testApp(Web)` loads the App's
 * `entry.ts`, on the memory Platform, with a fresh migrated database, and
 * answers requests and RPC calls in memory. Mail, Jobs and Events are faked
 * with Layers on top of the entry's services, and recorded for assertions.
 */
import {
	Clock,
	ConfigProvider,
	Context,
	Effect,
	Exit,
	Layer,
	Option,
	Predicate,
	Schema,
	type Scope,
	type Stream,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";

import { appServices, type SpaceApp } from "../app.ts";
import { APP, type App } from "../apps.ts";
import { Auth } from "../auth/auth.ts";
import { SpaceError } from "../errors.ts";
import { firstOf } from "../http/api.ts";
import { httpLayer, outerMiddleware, routerConfig } from "../http/app.ts";
import { EventListeners } from "../jobs/event.ts";
import {
	JobDispatcher,
	jobInfo,
	runEnvelope,
	type AnyJob,
	type JobEnvelope,
	type RunOutcome,
} from "../jobs/job.ts";
import type { AnyNotification } from "../notifications/notification.ts";
import { NotificationRecorder, type SentNotification } from "../notifications/recorder.ts";
import { generateKey } from "../services/crypt.ts";
import { fake as fakeHttp, TestHttp, type HttpFake, type SentRequest } from "../services/http.ts";
import { MailOutbox, type SentMail, MailDriver } from "../services/mail/index.ts";
import type { User } from "../ui/access.ts";
import { apiGroup, apiServices, RPC_PATH, rpcProtocol, type ApiService } from "../ui/api.ts";
import { fieldErrorsOf } from "../ui/define.ts";

export {
	memoryCapabilities,
	memoryDatabase,
	memoryPostgres,
	platform as memoryPlatform,
} from "./platform.ts";
export type { SentMail } from "../services/mail/index.ts";

const ORIGIN = "http://app.test";

/** The header `actingAs` sends; only `testApp`'s own requests carry it. */
const ACTING_AS = "x-spacefn-acting-as";

type Implementation<S> = S extends { toLayer(build: infer B): unknown }
	? Extract<B, (...args: any) => any>
	: never;

/** A Query or Command, from `Query.make` or `Command.make`. */
export interface Callable {
	readonly key: string;
	readonly "~spacefn/Api": unknown;
}

/** What a Query or Command takes. */
export type PayloadOf<S> = Implementation<S> extends (payload: infer P) => unknown ? P : never;

/** How a call of a Query or Command ends: its success, or a declared error (`FieldErrors` for a bad Command payload). */
export type ExitOf<S> =
	Implementation<S> extends (payload: any) => Effect.Effect<infer A, infer E, any>
		? Exit.Exit<A, E>
		: // A live Query streams: the call ends with its first result.
			Implementation<S> extends (payload: any) => Stream.Stream<infer A, infer E, any>
			? Exit.Exit<A, E>
			: never;

/** A Job `dispatch` sent while the test ran, and how its inline run ended. */
export interface DispatchedJob {
	/** The Job's tag. */
	readonly job: string;
	/** The payload as it was queued: a `Model.ref` field is the row's key. */
	readonly payload: unknown;
	/** `undefined` while it runs, and when `jobs: "record"`. */
	readonly outcome: RunOutcome | undefined;
}

/** What `testApp` takes beside the App. */
export interface TestAppOptions<R = never> {
	/**
	 * The env variables the App's Resources read. Default: none, so a test
	 * doesn't read the machine's, but for a fresh `APP_KEY` for Crypt.
	 */
	readonly env?: Readonly<Record<string, unknown>>;
	/**
	 * Services over the entry's, built with them: a stand-in for one of the
	 * App's own services, e.g. a database the app opens itself.
	 */
	readonly services?: Layer.Layer<any, unknown, R>;
	/** `inline` (default): a dispatched Job runs at once, in the dispatcher's fiber. `record`: it is only recorded. */
	readonly jobs?: "inline" | "record";
	/**
	 * The network, faked: `Http.fake({ "api.stripe.com/v1/*": Http.json({...}) })`.
	 * The App's `HttpClient` answers from it, and a request it doesn't match fails the test.
	 * Default: a fake that answers nothing, so no test reaches a real service by
	 * accident; `Http.real()` sends the requests for real.
	 */
	readonly http?: HttpFake;
}

export interface TestApp {
	/**
	 * Sends a request to the App. A path is resolved against `http://app.test`.
	 * Like a browser, the App keeps the cookies its responses set and sends them back.
	 */
	readonly fetch: (input: string | Request, init?: RequestInit) => Effect.Effect<Response>;
	/** A form post, as a browser sends one: `app.post("/todos", { title: "Ship" })`. */
	readonly post: (
		path: string,
		fields: Readonly<Record<string, string>>,
		init?: Omit<RequestInit, "body" | "method">,
	) => Effect.Effect<Response>;
	/**
	 * Calls a Query or Command the way a page does, over RPC, and gives how it
	 * ended: `yield* app.rpc(CreateShop, { slug: "acme" })` is an `Exit` with
	 * its success or a declared error. A defect, a refused `access` included,
	 * is a `Die` in the `Exit`, as the page sees it. A Query or Command the App
	 * doesn't declare fails the test.
	 */
	readonly rpc: <S extends Callable>(
		service: S,
		...payload: {} extends PayloadOf<S> ? [payload?: PayloadOf<S>] : [payload: PayloadOf<S>]
	) => Effect.Effect<ExitOf<S>>;
	/**
	 * Runs an Effect with the App's services, e.g. a factory: `yield* app.run(UserFactory.create())`.
	 * It runs on the test's clock, as the App's handlers do: inside `it.effect`, a TestClock.
	 */
	readonly run: <A, E>(effect: Effect.Effect<A, E, any>) => Effect.Effect<A, E>;
	/** The same App, with every request and call made as `user`. */
	readonly actingAs: (user: unknown) => TestApp;
	readonly http: {
		/** The requests the App sent through the fake, in order. */
		readonly sent: () => readonly SentRequest[];
		/** Fails the test unless some request sent so far passes `predicate`. */
		readonly assertSent: (predicate: (request: SentRequest) => boolean) => void;
	};
	readonly mail: {
		/** The mail sent so far, or only that of one Mailable. */
		readonly sent: (mailable?: object) => readonly SentMail[];
	};
	readonly notifications: {
		/** The Notifications sent or queued so far, or only those of one class. */
		readonly sent: <N extends AnyNotification = AnyNotification>(
			notification?: N,
		) => readonly SentNotification<N>[];
	};
	readonly jobs: {
		/** The Jobs dispatched so far, or only those of one Job. */
		readonly dispatched: (job?: AnyJob) => readonly DispatchedJob[];
	};
	readonly events: {
		/** The Events dispatched so far, or only those of one Event. */
		readonly dispatched: <E = object>(
			event?: (abstract new (...args: any) => E) & { readonly tag: string },
		) => readonly E[];
	};
}

const testError = (message: string, hint: string) =>
	new SpaceError({ code: "TEST_APP", message, hint });

const isSpaceApp = (value: unknown): value is SpaceApp =>
	Predicate.hasProperty(value, "manifest") && Predicate.hasProperty(value, "options");

/** The App's `entry.ts`, through the entries the Vite plugin lists. */
const entryOf = (app: App): Effect.Effect<SpaceApp, SpaceError> =>
	Effect.gen(function* () {
		const { name } = app[APP];
		const { entries } = yield* Effect.promise(() => import("spacefn/internal/entries"));
		const load = entries[name];
		if (!load)
			return yield* testError(
				`No entry.ts for the App "${name}"`,
				"Run the tests with the spacefn Vite plugin: configs/vitest.ts merges configs/vite.ts, which has plugins: [space()]. Or pass the entry: testApp(entry).",
			);
		const module = yield* Effect.promise(load);
		if (!isSpaceApp(module.default))
			return yield* testError(
				`The entry.ts of the App "${name}" doesn't export app(manifest, ...) by default`,
				"Export the App with: export default app(manifest, { ... })",
			);
		return module.default;
	});

const mailableTag = (mailable: object) =>
	(mailable as { readonly "~spacefn/Mailable"?: { readonly tag: string } })["~spacefn/Mailable"]
		?.tag;

/**
 * Boots an App in memory for a test: its `entry.ts` (found by the App's
 * name), on the memory Platform, with every database fresh and migrated. It
 * lives as long as the test's Scope, so each test gets its own.
 *
 * ```ts
 * it.effect("opens a shop", () =>
 *   Effect.gen(function* () {
 *     const app = yield* testApp(Shops);
 *     const user = yield* app.run(UserFactory.create());
 *     const exit = yield* app.actingAs(user).rpc(CreateShop, { slug: "acme", name: "Acme" });
 *     expect(Exit.isSuccess(exit)).toBe(true);
 *     expect(app.mail.sent(WelcomeMail)).toHaveLength(1);
 *   }),
 * );
 * ```
 *
 * Pass the entry itself (`testApp(entry)`) to boot one the plugin doesn't list.
 */
export const testApp = <R = never>(
	app: App | SpaceApp,
	options: TestAppOptions<R> = {},
): Effect.Effect<TestApp, unknown, Scope.Scope | R> =>
	Effect.gen(function* () {
		const space = isSpaceApp(app) ? app : yield* entryOf(app);
		const jobs: DispatchedJob[] = [];
		const events: { readonly tag: string; readonly event: object }[] = [];
		const users = new Map<string, unknown>();
		const cookies = new Map<string, string>();

		const dispatcher = Layer.succeed(JobDispatcher, {
			dispatch: (job: AnyJob, envelope: JobEnvelope) =>
				Effect.gen(function* () {
					const index =
						jobs.push({ job: jobInfo(job).tag, payload: envelope.payload, outcome: undefined }) - 1;
					if (options.jobs === "record") return;
					// One run, as its last: a failure is given up and logged, not retried.
					// The Job too: the one a queue's Mailables or Notifications get may be in no App's jobs.
					const outcome = yield* runEnvelope(
						jobInfo(job).queue,
						[job, ...(space.options.jobs ?? [])],
						envelope,
						{
							id: `test-${index + 1}`,
							attempts: envelope.tries,
						},
					);
					jobs[index] = { ...jobs[index]!, outcome };
				}) as Effect.Effect<void>,
		});
		const recordEvents = Layer.effect(
			EventListeners,
			Effect.gen(function* () {
				const own = yield* EventListeners;
				const record = (tag: string) => (event: object) =>
					Effect.sync(() => void events.push({ tag, event }));
				return new (class extends Map<string, readonly unknown[]> {
					override get(tag: string) {
						return [record(tag), ...(own.get(tag) ?? [])];
					}
				})();
			}),
		);
		const actingAs = Layer.effect(
			Auth,
			Effect.gen(function* () {
				const own = yield* Effect.serviceOption(Auth);
				const app = <A, E = never>(use: (auth: Auth["Service"]) => Effect.Effect<A, E>) =>
					Option.isSome(own)
						? use(own.value)
						: Effect.die(
								testError(
									"This App has no Auth",
									"Provide Auth.session({ user }) in the entry's services.",
								),
							);
				return Auth.of({
					// A request from `actingAs` is its user's; the rest are the App's Auth's.
					current: Effect.gen(function* () {
						const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);
						const id = Option.isSome(request) ? request.value.headers[ACTING_AS] : undefined;
						if (id !== undefined && users.has(id)) return Option.some(users.get(id) as User);
						return Option.isSome(own) ? yield* own.value.current : Option.none();
					}),
					keyOf: (user) =>
						Option.isSome(own) ? own.value.keyOf(user) : String((user as { id?: unknown }).id),
					login: (user) => app((auth) => auth.login(user)),
					logout: app((auth) => auth.logout),
					logoutAll: (user, options) => app((auth) => auth.logoutAll(user, options)),
					deleteExpiredSessions: app((auth) => auth.deleteExpiredSessions),
					// `actingAs` signs in as a session does, which may do everything.
					can: (ability) =>
						Effect.gen(function* () {
							const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);
							const id = Option.isSome(request) ? request.value.headers[ACTING_AS] : undefined;
							if (id !== undefined && users.has(id)) return true;
							return Option.isSome(own) ? yield* own.value.can(ability) : false;
						}),
					token: (user, tokenOptions) => app((auth) => auth.token(user, tokenOptions)),
					revokeTokens: (user) => app((auth) => auth.revokeTokens(user)),
					tokens: (user) => app((auth) => auth.tokens(user)),
					revokeToken: (user, id) => app((auth) => auth.revokeToken(user, id)),
				});
			}),
		);
		const notifications: SentNotification[] = [];
		const recordNotifications = Layer.succeed(NotificationRecorder, (sent) => {
			notifications.push(sent);
		});
		const fakes = Layer.mergeAll(
			MailDriver.memory,
			dispatcher,
			recordEvents,
			recordNotifications,
			actingAs,
		);
		const http = options.http ?? fakeHttp({});
		const entry = Layer.provideMerge(
			(options.services ?? Layer.empty) as Layer.Layer<any, unknown, any>,
			appServices(space),
		);
		const built = (yield* Layer.build(
			Layer.provideMerge(
				Layer.provideMerge(fakes, entry),
				Layer.merge(
					ConfigProvider.layer(
						ConfigProvider.fromUnknown({ APP_KEY: generateKey(), ...options.env }),
					),
					Layer.succeed(TestHttp, http),
				),
			),
		)) as Context.Context<any>;
		// Handlers answer on the test's clock, as `run` does: under `it.effect` that's its
		// TestClock, so a TOTP code made with `run` is one a handler accepts.
		const clock = yield* Clock.Clock;
		const context = Context.add(built, Clock.Clock, clock);

		const web = HttpRouter.toWebHandler(
			httpLayer(space.manifest, Layer.succeedContext(context) as Layer.Layer<any>, {
				before: outerMiddleware(space.options),
				routes: space.options.routes ?? [],
			}).pipe(Layer.provide(HttpServer.layerServices)),
			{ disableLogger: true, routerConfig },
		);
		yield* Effect.addFinalizer(() => Effect.promise(web.dispose));

		const outbox = Context.get(context, MailOutbox);
		const services = apiServices((space.manifest.api ?? []).map((api) => api.shared));

		/** Keeps the cookies a response sets, as a browser does, for the requests after it. */
		const remember = (response: Response) => {
			for (const header of response.headers.getSetCookie()) {
				const [pair = "", ...attributes] = header.split(";").map((part) => part.trim());
				const at = pair.indexOf("=");
				const name = pair.slice(0, at);
				const value = pair.slice(at + 1);
				const expired = attributes.some((attribute) => {
					const [key = "", setting = ""] = attribute.split("=");
					if (key.toLowerCase() === "max-age") return Number(setting) <= 0;
					if (key.toLowerCase() === "expires")
						return Date.parse(setting) <= clock.currentTimeMillisUnsafe();
					return false;
				});
				if (expired || value === "") cookies.delete(name);
				else cookies.set(name, value);
			}
			return response;
		};

		const view = (headers: Readonly<Record<string, string>>): TestApp => {
			const send = (input: string | Request, init?: RequestInit) => {
				const request =
					typeof input === "string" ? new Request(new URL(input, ORIGIN), init) : input;
				const all = new Headers(request.headers);
				for (const [name, value] of Object.entries(headers)) all.set(name, value);
				// A browser sends its Origin with every POST, and the CSRF check reads it.
				if (!["GET", "HEAD"].includes(request.method) && !all.has("origin"))
					all.set("origin", ORIGIN);
				if (cookies.size > 0 && !all.has("cookie"))
					all.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
				return web.handler(new Request(request, { headers: all })).then(remember);
			};
			const fetch: TestApp["fetch"] = (input, init) => Effect.promise(() => send(input, init));
			const call = (service: ApiService, payload: unknown) =>
				Effect.gen(function* () {
					const sent =
						service.info.kind === "command"
							? yield* Schema.encodeUnknownEffect(
									service.info.payload as Schema.Codec<unknown, unknown>,
								)(payload).pipe(Effect.mapError(fieldErrorsOf))
							: payload;
					const client = yield* RpcClient.make(apiGroup([service]), { flatten: true });
					const answer = (client as unknown as (tag: string, payload: unknown) => unknown)(
						service.key,
						sent,
					);
					// A live Query streams: its first result.
					return yield* firstOf(answer as Effect.Effect<unknown, unknown>).pipe(
						Effect.catchIf(
							(error) => Predicate.isTagged(error, "RpcClientError"),
							(error) => Effect.die(error),
						),
					);
				}).pipe(
					Effect.provide(rpcProtocol(`${ORIGIN}${RPC_PATH}`)),
					Effect.provide([RpcSerialization.layerNdjson, FetchHttpClient.layer]),
					Effect.provideService(FetchHttpClient.Fetch, ((input, init) =>
						send(new Request(input, init))) as typeof globalThis.fetch),
					Effect.scoped,
					Effect.exit,
				);
			return {
				fetch,
				post: (path, fields, init = {}) => {
					const all = new Headers(init.headers);
					all.set("content-type", "application/x-www-form-urlencoded");
					return fetch(path, {
						...init,
						method: "POST",
						headers: all,
						body: new URLSearchParams(fields).toString(),
					});
				},
				rpc: ((callable: Callable, payload: unknown = {}) => {
					const service = services.find((candidate) => candidate.key === callable.key);
					if (!service)
						return Effect.die(
							testError(
								`${callable.key} is not a Query or Command of this App`,
								"Declare it in an api.ts of the App's modules, with its handler in the api.server.ts beside it.",
							),
						);
					return call(service, payload);
				}) as TestApp["rpc"],
				run: (effect) =>
					effect.pipe(
						Effect.updateContext((own: Context.Context<any>) => Context.merge(own, context)),
					) as Effect.Effect<never>,
				actingAs: (user) => {
					const id = String(users.size + 1);
					users.set(id, user);
					return view({ ...headers, [ACTING_AS]: id });
				},
				http: {
					sent: () => http.sent(),
					assertSent: (predicate) => http.assertSent(predicate),
				},
				mail: {
					sent: (mailable) => {
						const all = Effect.runSync(outbox.sent);
						const tag = mailable && mailableTag(mailable);
						return tag === undefined ? all : all.filter((mail) => mail.mailable === tag);
					},
				},
				notifications: {
					sent: (notification) =>
						(notification
							? notifications.filter((sent) => sent.notification instanceof notification)
							: [...notifications]) as never,
				},
				jobs: {
					dispatched: (job) =>
						job ? jobs.filter((sent) => sent.job === jobInfo(job).tag) : [...jobs],
				},
				events: {
					dispatched: (event) =>
						events
							.filter((sent) => event === undefined || sent.tag === event.tag)
							.map((sent) => sent.event) as never,
				},
			};
		};
		return view({});
	});
