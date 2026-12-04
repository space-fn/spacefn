/**
 * The Cloudflare **Platform**, for `infra/app.ts`: each App is a Worker, built
 * by Vite. Its runtime half is `spacefn/cloudflare/runtime`.
 *
 * ```ts
 * import { Cloudflare } from "spacefn/cloudflare";
 * export default Stack.make("shop", { platform: Cloudflare, apps: [Web] });
 * ```
 */
import * as CF from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

import { neonProject } from "./neon.ts";
import type { DeployApp, Platform } from "./stack.ts";

const deploy = (app: DeployApp) =>
	Effect.gen(function* () {
		const stage = yield* Alchemy.Stage;
		const bindings: Record<string, any> = {
			// Kv and Blob. R2 must be enabled on the account.
			KV: yield* app.shared("KV", CF.KV.Namespace("KV")),
			BLOB: yield* app.shared("BLOB", CF.R2.Bucket("BLOB")),
			// The Durable Objects behind Bus and RateLimiter.
			SPACE_BUS: CF.DurableObject("SpaceBus"),
			SPACE_RATE_LIMITER: CF.DurableObject("SpaceRateLimiter"),
			...app.variables,
		};

		for (const db of app.databases)
			if (db.driver === "d1")
				bindings[db.binding] = yield* app.shared(db.binding, CF.D1.Database(db.binding));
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
			bindings[binding] = yield* app.shared(binding, CF.R2.Bucket(binding));

		// Queue names are unique per account, so they carry the Stack and stage.
		const prefix = `${app.stack}-${stage}-`.toLowerCase();
		bindings.SPACE_QUEUE_PREFIX = prefix;
		const queues = new Map<string, CF.Queues.Queue>();
		for (const { name, binding } of [...app.queues, ...app.consumes]) {
			const queue = yield* app.shared(binding, CF.Queues.Queue(binding, { name: prefix + name }));
			bindings[binding] = queue;
			queues.set(binding, queue);
		}

		for (const { className, binding } of app.durableObjects)
			bindings[binding] = CF.DurableObject(className);
		for (const { className, binding } of app.workflows)
			bindings[binding] = CF.Workflow(className, { className });

		const space = app.out ? `.space/${app.out}` : ".space";
		const up = app.out ? "../../" : "../";
		const worker = yield* CF.Website.Vite(app.id("Worker"), {
			// Vite runs in .space/: its vite.config.ts is configs/vite.ts, and entry.ts runs the App's entry.ts.
			rootDir: space,
			main: "./entry.ts",
			crons: [...app.crons],
			env: bindings,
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
		});

		for (const { binding } of app.consumes)
			yield* CF.Queues.Consumer(app.id(`${binding}_CONSUMER`), {
				queueId: queues.get(binding)!.queueId,
				scriptName: worker.workerName,
				// Each Job's tries and backoff decide its retries; this only stops a runaway.
				settings: { maxRetries: 100 },
			});

		return { url: worker.url };
	});

export const Cloudflare: Platform = {
	name: "cloudflare",
	providers: () => CF.providers(),
	// Deploy state in the Cloudflare account, so CI and other machines share it. Local under `space dev`.
	state: () => (process.env.ALCHEMY_DEV ? Alchemy.localState() : CF.state()),
	deploy,
};
