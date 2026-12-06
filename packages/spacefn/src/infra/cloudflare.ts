/**
 * The Cloudflare **Platform**, for `infra/app.ts`: each App is a Worker, built
 * by Vite. Its runtime half is `spacefn/cloudflare/runtime`.
 *
 * ```ts
 * import { Cloudflare } from "spacefn/cloudflare";
 * export default Stack.make("shop", { platform: Cloudflare, apps: [Web] });
 * ```
 *
 * `Cloudflare.with({ domain, workersDev, compatibilityDate })` is the same
 * Platform on your own domain.
 */
import * as CF from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";
import { SpaceError } from "spacefn";
import { cloudflareCron, failedQueue, queueBinding } from "spacefn/internal/runtime";

import { neonProject } from "./neon.ts";
import type { DeployApp, Platform } from "./stack.ts";

/** What `Cloudflare.with` takes: how the Apps' Workers are reached and which runtime they run on. */
export interface CloudflareDeployOptions {
	/**
	 * The hostname the Worker answers on, such as `"shop.example.com"`. Its zone
	 * must already be in the Cloudflare account; the DNS record and certificate
	 * are made for it. Left out, domains set in the dashboard are kept as they
	 * are. One Worker per hostname: with several Apps, give each its own with
	 * `App.make(name, { platform: Cloudflare.with({ domain }) })`.
	 */
	readonly domain?: string;
	/**
	 * `false` turns off the Worker's `workers.dev` address and its preview
	 * URLs, so it only answers on `domain`. On by default.
	 */
	readonly workersDev?: boolean;
	/**
	 * The Workers runtime's compatibility date. Pinned to
	 * {@link COMPATIBILITY_DATE} unless set, so an upgrade of the deploy
	 * tooling never changes how a deployed app behaves.
	 */
	readonly compatibilityDate?: string;
}

/** The compatibility date spacefn is tested on. Raised with spacefn's own releases. */
export const COMPATIBILITY_DATE = "2026-11-17";

/** The Worker's own settings from the options. `space dev` runs on localhost, with no domain. */
export const workerSettings = (options: CloudflareDeployOptions, dev: boolean) => ({
	compatibility: { date: options.compatibilityDate ?? COMPATIBILITY_DATE },
	...(options.domain !== undefined && !dev ? { domain: options.domain } : {}),
	...(options.workersDev !== undefined && !dev ? { workersDev: options.workersDev } : {}),
});

/** A variable named as a binding would take its place in the Worker's env: the deploy stops. */
export const shadowedBindings = (
	app: string,
	variables: Readonly<Record<string, unknown>>,
	bindings: Readonly<Record<string, unknown>>,
) => {
	const taken = Object.keys(variables).filter((name) => name in bindings);
	return taken.length === 0
		? Effect.void
		: Effect.fail(
				new SpaceError({
					code: "DEPLOY_ENV_RESERVED",
					message: `App ${app} has variables named as its Worker's bindings: ${taken.join(", ")}`,
					file: "infra/env.ts",
					hint: "Give each another name: a Worker's variables and bindings share one env.",
				}),
			);
};

/** Two Workers can't answer on one domain: the second App of a Platform with a `domain` stops the deploy. */
export const oneAppPerDomain = (domain: string | undefined) => {
	let first: string | undefined;
	return (app: string) => {
		if (domain === undefined || process.env.ALCHEMY_DEV) return Effect.void;
		first ??= app;
		return first === app
			? Effect.void
			: Effect.fail(
					new SpaceError({
						code: "DEPLOY_DOMAIN_SHARED",
						message: `Apps ${first} and ${app} would both deploy to ${domain}`,
						file: "infra/app.ts",
						hint: "Give each App its own: App.make(name, { platform: Cloudflare.with({ domain }) }), and leave the domain off the Stack's Platform.",
					}),
				);
	};
};

const deploy = (options: CloudflareDeployOptions) => {
	const claim = oneAppPerDomain(options.domain);
	return (app: DeployApp) => deployApp(options, app, claim);
};

const deployApp = (
	options: CloudflareDeployOptions,
	app: DeployApp,
	claim: ReturnType<typeof oneAppPerDomain>,
) =>
	Effect.gen(function* () {
		yield* claim(app.name);
		const stage = yield* Alchemy.Stage;
		const bindings: Record<string, any> = {
			// Kv and Blob. R2 must be enabled on the account.
			KV: yield* app.shared("KV", app.keep(CF.KV.Namespace("KV"))),
			BLOB: yield* app.shared("BLOB", app.keep(CF.R2.Bucket("BLOB"))),
			// The Durable Objects behind Bus and RateLimiter.
			SPACE_BUS: CF.DurableObject("SpaceBus"),
			SPACE_RATE_LIMITER: CF.DurableObject("SpaceRateLimiter"),
		};

		for (const db of app.databases)
			if (db.driver === "d1")
				bindings[db.binding] = yield* app.shared(db.binding, app.keep(CF.D1.Database(db.binding)));
			else if (db.driver === "neon") {
				// Neon behind Hyperdrive, which pools and caches the Worker's connections.
				const project = yield* neonProject(app, db);
				bindings[db.binding] = yield* app.shared(
					`${db.binding}_HYPERDRIVE`,
					CF.Hyperdrive.Connection(`${db.binding}_HYPERDRIVE`, {
						origin: project.origin,
						dev: project.pooledOrigin,
					}),
				);
			}

		// One R2 bucket per bucket Resource, bound only to the Apps that list it.
		for (const { binding } of app.buckets)
			bindings[binding] = yield* app.shared(binding, app.keep(CF.R2.Bucket(binding)));

		// Queue names are unique per account, so they carry the Stack and stage.
		const prefix = `${app.stack}-${stage}-`.toLowerCase();
		bindings.SPACE_QUEUE_PREFIX = prefix;
		const queues = new Map<string, CF.Queues.Queue>();
		for (const { name, binding } of [...app.queues, ...app.consumes]) {
			const queue = yield* app.shared(binding, CF.Queues.Queue(binding, { name: prefix + name }));
			bindings[binding] = queue;
			queues.set(binding, queue);
		}

		// Where each consumed queue's given-up Jobs are kept; the Worker moves them there itself.
		for (const { name } of app.consumes) {
			const failed = queueBinding(failedQueue(name));
			bindings[failed] = yield* app.shared(
				failed,
				CF.Queues.Queue(failed, { name: prefix + failedQueue(name) }),
			);
		}

		for (const { className, binding } of app.durableObjects)
			bindings[binding] = CF.DurableObject(className);
		for (const { className, binding } of app.workflows)
			bindings[binding] = CF.Workflow(className, { className });

		yield* shadowedBindings(app.name, app.variables, bindings);
		Object.assign(bindings, app.variables);

		const space = app.out ? `.space/${app.out}` : ".space";
		const up = app.out ? "../../" : "../";
		const settings = {
			// Vite runs in .space/: its vite.config.ts is configs/vite.ts, and entry.ts runs the App's entry.ts.
			rootDir: space,
			main: "./entry.ts",
			crons: app.crons.map(cloudflareCron),
			env: bindings,
			...workerSettings(options, Boolean(process.env.ALCHEMY_DEV)),
			...(app.devPort ? { dev: { port: app.devPort, strictPort: true } } : {}),
			// What a deploy hashes to tell whether to rebuild, from .space/.
			memo: {
				include: [
					"**/*",
					`${up}app/**`,
					`${up}infra/**`,
					`${up}configs/**`,
					`${up}package.json`,
					...app.folders.map((folder) => `${up}${folder}/**`),
				],
				exclude: ["data/**"],
				lockfile: true,
			},
		};
		const worker = yield* app.own("Worker", (id) => CF.Website.Vite(id, settings));

		for (const { name, binding } of app.consumes)
			yield* app.own(`${binding}_CONSUMER`, (id) =>
				CF.Queues.Consumer(id, {
					queueId: queues.get(binding)!.queueId,
					scriptName: worker.workerName,
					// Each Job's tries and backoff decide its retries; this only stops a runaway,
					// which ends in the failed queue too.
					deadLetterQueue: prefix + failedQueue(name),
					settings: { maxRetries: 100 },
				}),
			);

		return { url: worker.url };
	});

const platform = (options: CloudflareDeployOptions): Platform => ({
	name: "cloudflare",
	providers: () => CF.providers(),
	// Deploy state in the Cloudflare account, so CI and other machines share it. Local under `space dev`.
	state: () => (process.env.ALCHEMY_DEV ? Alchemy.localState() : CF.state()),
	deploy: deploy(options),
});

export const Cloudflare: Platform & {
	/**
	 * The Platform with a domain, without `workers.dev`, or on another
	 * compatibility date:
	 *
	 * ```ts
	 * platform: Cloudflare.with({ domain: "shop.example.com", workersDev: false })
	 * ```
	 */
	readonly with: (options: CloudflareDeployOptions) => Platform;
} = { ...platform({}), with: platform };
