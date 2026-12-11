import { Layer } from "effect";
import { Statement } from "effect/sql";

import { resources } from "./app-layer.ts";
import type { DurationInput } from "./duration.ts";
import type { CsrfOptions } from "./http/csrf.ts";
import type { Middleware } from "./http/middleware.ts";
import { OnError, type ErrorHandler } from "./http/respond.ts";
import {
	EventListeners,
	listenersByEvent,
	type Listening,
	type ListeningRequirements,
} from "./jobs/event.ts";
import { jobInfo, type AnyJob, type JobRequirements } from "./jobs/job.ts";
import type { Scheduled, ScheduledRequirements } from "./jobs/schedule.ts";
import { LangModules } from "./lang/lang.ts";
import { jsonLogs } from "./logs.ts";
import type { SpaceManifest } from "./manifest.ts";
import { queuedNotificationJobs } from "./notifications/send.ts";
import { INFRA } from "./resource.ts";
import type { InboxHandler, InboxRequirements } from "./services/mail/inbox.ts";
import { queuedMailJobs } from "./services/mail/index.ts";
import { telemetry } from "./telemetry.ts";

/** Options only the Bun Platform reads. */
export interface BunOptions {
	/** Default `PORT`, else 3000. */
	readonly port?: number;
	/** Default `HOST`, else every interface, IPv6 and IPv4 (`::`). */
	readonly hostname?: string;
	/** How long a connection may idle. Default `"60 seconds"`, above live pages' 15s keepalive. */
	readonly idleTimeout?: DurationInput;
	/**
	 * How long the requests in flight get to finish when the server is stopped
	 * (SIGTERM); connections still open after that, live pages included, are
	 * closed. The Job in hand and running scheduled tasks get the same before
	 * they are interrupted. Default `"10 seconds"`. Keep it below what the host waits before it kills the
	 * process (30s in the generated Stack).
	 */
	readonly drainTimeout?: DurationInput;
}

/** Options only the Cloudflare Platform reads. */
export interface CloudflareOptions {
	/**
	 * More Worker handlers, beside the `fetch`, `queue` and `scheduled` that
	 * spacefn makes: `email`, `tail`, ... Each gets the Worker's own arguments.
	 */
	readonly handlers?: Readonly<Record<string, (...args: any[]) => unknown>>;
}

export interface AppOptions {
	/**
	 * The App's own services, in order: each layer can use the ones before it, and
	 * routes, pages, Jobs, schedules and listeners can use them all. The Platform's
	 * Capabilities, the Resources the App lists and telemetry come first, from the manifest.
	 */
	readonly services?: readonly Layer.Any[];
	/**
	 * The Jobs this App runs: it consumes their queues. A queue's Jobs all run
	 * in one App; other Apps can still dispatch them.
	 */
	readonly jobs?: readonly AnyJob[];
	/** What runs on a schedule: `Schedule.dailyAt("03:00").run(...)`. */
	readonly schedule?: readonly Scheduled[];
	/** Each Event's listeners: `ShopCreated.listen([SendWelcome])`. */
	readonly listen?: readonly Listening[];
	/** What runs on each mail an Inbox receives: `Support.handle(mail => ...)`. */
	readonly inboxes?: readonly InboxHandler[];
	/** Middleware around every request, outside `app/routes/_middleware.ts`: `Middleware.staticFiles()`, ... */
	readonly before?: readonly Middleware[];
	/** Effect `HttpRouter` layers beside the file routes, e.g. an `HttpApi`. */
	readonly routes?: readonly Layer.Any[];
	/**
	 * The cross-site check on every request that changes something (`Middleware.csrf()`), which is on
	 * unless this is `false`. Give its options here: the session `cookie`, and other
	 * `origins` that may post to the App. Turn it off only for an App that browsers on other
	 * sites are meant to call and that signs nobody in with a cookie.
	 */
	readonly csrf?: CsrfOptions | false;
	/** What a failed request answers with. Default `Middleware.errorPage`. */
	readonly onError?: ErrorHandler;
	/**
	 * How many reverse proxies you run in front of the App (nginx, a load
	 * balancer, CloudFront). The client's address is then read that many
	 * entries from the end of `X-Forwarded-For`, so `clientAddress` and the
	 * rate limits see each visitor, not the proxy. Default 0: the header is
	 * ignored. Leave it unset on Cloudflare, and
	 * never set it higher than the proxies you control: a client could then
	 * choose its own address.
	 */
	readonly trustProxy?: number;
	/**
	 * Whether a request's `traceparent` (or B3) header names its span's parent,
	 * so a trace runs on from the caller's. Default false: the header is
	 * dropped, since any visitor can send it, and with it keep a request out
	 * of the traces or add it to a trace of their choosing. Turn it on only
	 * for an App that nothing but your own services can reach.
	 */
	readonly trustTraceParent?: boolean;
	/**
	 * Whether each request writes a log line (`Sent HTTP response`, with its
	 * method, path and status). Default true. Turn it off when the platform
	 * already logs requests, or the traces are enough; a request that fails
	 * is then not logged here either, so keep `onError` or the traces.
	 */
	readonly requestLog?: boolean;
	readonly bun?: BunOptions;
	readonly cloudflare?: CloudflareOptions;
}

type ServicesIn<L> = L extends Layer.Layer<any, any, infer R> ? R : never;

/**
 * The App as its `entry.ts` describes it, for a Platform to run. `R` is what
 * its services, Jobs, schedule and listeners need, for the check in `App.make`.
 */
export interface SpaceApp<R = any> {
	readonly manifest: SpaceManifest;
	readonly options: AppOptions;
	readonly "~spacefn/requires"?: (_: never) => R;
}

/**
 * Describes the App, in its `entry.ts`: the file conventions (`manifest`)
 * and what runs with them. The generated Worker or Bun server runs it. Its
 * services start with the Platform's Capabilities, the Resources the App
 * lists (env variables, queues, databases) and telemetry, in that order.
 *
 * ```ts
 * export default App.entry(manifest, {
 *   services: [Auth.session({ user: User })],
 *   jobs: [SendWelcome],
 *   schedule: [Schedule.dailyAt("03:00").run(Sessions.deleteExpired)],
 *   listen: [ShopCreated.listen([SendWelcome])],
 *   before: [Middleware.staticFiles()],
 * });
 * ```
 */
export const entry = <
	L extends Layer.Any = never,
	J extends AnyJob = never,
	S extends Scheduled = never,
	E extends Listening = never,
	I extends InboxHandler = never,
>(
	manifest: SpaceManifest,
	options?: Omit<AppOptions, "services" | "jobs" | "schedule" | "listen" | "inboxes"> & {
		readonly services?: readonly L[];
		readonly jobs?: readonly J[];
		readonly schedule?: readonly S[];
		readonly listen?: readonly E[];
		readonly inboxes?: readonly I[];
	},
): SpaceApp<
	| ServicesIn<L>
	| JobRequirements<J>
	| ScheduledRequirements<S>
	| ListeningRequirements<E>
	| InboxRequirements<I>
> => ({
	manifest,
	options: {
		...options,
		services: [...manifestLayers(manifest), ...(options?.services ?? [])],
		jobs: [...(options?.jobs ?? []), ...queuedJobs(manifest)],
	},
});

/** What every App runs on: its Platform's Capabilities, its Resources and telemetry. */
const manifestLayers = (manifest: SpaceManifest): Layer.Any[] => [
	...(manifest.capabilities ? [manifest.capabilities(manifest)] : []),
	resources(manifest),
	telemetry(manifest),
];

/**
 * The Jobs the framework builds, one per queue that a loaded Mailable or
 * Notification class names, for the queues this App uses: `space gen` imports
 * the classes in the manifest, so they are loaded.
 */
const queuedJobs = (manifest: SpaceManifest): AnyJob[] => {
	const used = new Set(
		manifest.resources.flatMap((resource) => {
			const info = (resource as { readonly [INFRA]?: { kind: string; name: string } })[INFRA];
			return info?.kind === "queue" ? [info.name] : [];
		}),
	);
	return [...queuedMailJobs(), ...queuedNotificationJobs()].filter((job) =>
		used.has(jobInfo(job).queue),
	);
};

/** SQL spans are named `SQL <database>`; the statement is their `db.query.text`. */
const sqlSpanNames = Layer.succeed(
	Statement.SpanNameGenerator,
	(attributes: ReadonlyArray<readonly [string, unknown]>) =>
		`SQL ${Statement.spanName(attributes)}`,
);

/**
 * The app's services as one layer, each with the ones before it, its `onError`
 * and its listeners. A deployed App logs one JSON line per log
 * ({@link jsonLogs}); `space dev` keeps Effect's readable format. A
 * `Logger.layer` in the App's `services` takes its place.
 */
export const appServices = (app: SpaceApp): Layer.Layer<any, unknown, any> => {
	let services = (app.manifest.dev
		? sqlSpanNames
		: Layer.merge(sqlSpanNames, jsonLogs)) as Layer.Any as Layer.Layer<any, unknown, any>;
	for (const layer of app.options.services ?? [])
		services = Layer.provideMerge(layer as Layer.Layer<any, unknown, any>, services);
	if (app.options.onError)
		services = Layer.merge(services, Layer.succeed(OnError, app.options.onError));
	if (app.manifest.lang)
		services = Layer.merge(services, Layer.succeed(LangModules, app.manifest.lang.module));
	if (app.options.listen?.length)
		services = Layer.merge(
			services,
			Layer.succeed(EventListeners, listenersByEvent(app.options.listen)),
		);
	return services;
};
