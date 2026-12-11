// Reads an App's `entry.ts` for what its Platform deploys besides the Worker:
// the queues its Jobs run on and the crons of its schedule.
import { join } from "node:path";

import { Effect, Predicate } from "effect";
import { SpaceError } from "spacefn/internal/runtime";
import {
	INFRA,
	isJob,
	isScheduled,
	jobInfo,
	type QueueInfo,
	type SpaceApp,
} from "spacefn/internal/runtime";
import type { Plugin } from "vite";

/** What an App runs in the background, as its deploy needs it. */
export interface Background {
	/** The queues its `jobs` run on, once each: it consumes them. */
	readonly queues: readonly QueueInfo[];
	/** Its `schedule`, in UTC: each task with every cron it has in a year. */
	readonly schedule: readonly {
		readonly name: string;
		readonly cron: string;
		readonly crons: readonly string[];
		readonly timezone: string | undefined;
	}[];
}

const CLOUDFLARE = "\0space:cloudflare-stub:";

/**
 * Provides `spacefn/platform` as `code` where the App's own build is not there.
 * It is aliased, not only resolved: Vite hands an import of a package in
 * node_modules (spacefn, as an app installs it) to Node before a plugin's
 * `resolveId` sees it.
 */
export const platformModule = (name: string, code: string): Plugin => {
	const id = `\0space:platform:${name}`;
	return {
		name: `spacefn:${name}-platform`,
		enforce: "pre",
		config: () => ({ resolve: { alias: [{ find: /^spacefn\/platform$/, replacement: id }] } }),
		resolveId: (source) => (source === id ? id : undefined),
		load: (source) => (source === id ? code : undefined),
	};
};

/** `spacefn/platform` with no services: reading an entry only needs its `jobs` and `schedule`. */
export const stubPlatform = platformModule(
	"stub",
	'import { Layer } from "effect";\nexport const platform = () => Layer.empty;\n',
);

/**
 * Stands in for what only exists in the App's own build: `cloudflare:*`
 * (workerd's) and a `.md` import's page (rendered by spacefn-docs). Aliased
 * like `platformModule`, for the same reason.
 */
export const stubs: Plugin = {
	name: "spacefn:entry-stubs",
	enforce: "pre",
	config: () => ({
		resolve: { alias: [{ find: /^(cloudflare:.*)$/, replacement: `${CLOUDFLARE}$1` }] },
	}),
	resolveId: (id) => (id.startsWith(CLOUDFLARE) ? id : undefined),
	load: (id) =>
		id.endsWith(".md")
			? 'export default { html: "", toc: [], frontmatter: {}, title: undefined };\n'
			: id.startsWith(CLOUDFLARE)
				? [
						"export class DurableObject {}",
						"export class WorkerEntrypoint {}",
						"export class WorkflowEntrypoint {}",
						"export class RpcTarget {}",
						"export const env = {};",
						"export default {};",
					].join("\n")
				: undefined,
};

const isSpaceApp = (value: unknown): value is SpaceApp =>
	Predicate.hasProperty(value, "manifest") && Predicate.hasProperty(value, "options");

/** The background work of the App whose entry is `entry`, from `root`. Run `space gen` first. */
export const loadBackground = (
	root: string,
	entry: string,
): Effect.Effect<Background, SpaceError> =>
	Effect.gen(function* () {
		const module = yield* Effect.tryPromise({
			try: async () => {
				const { runnerImport } = await import("vite");
				const { module } = await runnerImport<Record<string, unknown>>(join(root, entry), {
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [stubPlatform, stubs],
				});
				return module;
			},
			catch: (cause) =>
				new SpaceError({
					code: "ENTRY_LOAD",
					message: `Could not load ${entry}: ${cause instanceof Error ? cause.message : String(cause)}`,
					hint: "A deploy reads the entry's jobs and schedule: fix the error, and run space gen if .space/ is missing.",
					file: entry,
				}),
		});
		const app = module.default;
		if (!isSpaceApp(app))
			return yield* new SpaceError({
				code: "ENTRY_DEFAULT",
				message: `${entry}'s default export is not an App`,
				hint: 'export default App.entry(manifest, { ... }), with App from "spacefn".',
				file: entry,
			});
		const queues = new Map<string, QueueInfo>();
		for (const job of app.options.jobs ?? []) {
			if (!isJob(job)) continue;
			const info = jobInfo(job).queueResource[INFRA] as QueueInfo;
			queues.set(info.name, info);
		}
		const schedule = (app.options.schedule ?? [])
			.filter(isScheduled)
			.map(({ name, cron, crons, timezone }) => ({ name, cron, crons, timezone }));
		return { queues: [...queues.values()], schedule };
	});
