import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as Alchemy from "alchemy";
import { Effect, Layer, type Redacted } from "effect";
import { SpaceError, type DbDriver, type PlatformName, type PlatformRef } from "spacefn";
import {
	APP,
	INFRA,
	isObserve,
	OBSERVE,
	STACK,
	type App,
	type BucketInfo,
	type DatabaseInfo,
	type EnvInfo,
	type ObserveInfo,
	type QueueInfo,
	type StackInfo,
} from "spacefn/internal/runtime";

import { loadBackground } from "./load-entry.ts";
import { neonProviders } from "./neon.ts";
import { variables } from "./variables.ts";

/** A database an App opens at startup, with its driver resolved for the App's Platform. */
export interface DeployDatabase {
	readonly name: string;
	readonly binding: string;
	readonly driver: DbDriver;
}

export interface DeployBinding {
	readonly name: string;
	readonly binding: string;
}

export interface DeployClass {
	readonly className: string;
	readonly binding: string;
}

/** One App, as its Platform deploys it: what `infra/app.ts` lists and `space gen` found in its folder. */
export interface DeployApp {
	readonly stack: string;
	readonly name: string;
	/** Its folder in `.space/`: `""` for a Stack of one App, else its name. */
	readonly out: string;
	/** Its place in the Stack's `apps`, from 0. */
	readonly index: number;
	/** `package.json` `imports` folders, which a deploy hashes with `app/`. */
	readonly folders: readonly string[];
	/** Its env variables, the libSQL ones of its databases and OpenTelemetry's; secrets `Redacted`. */
	readonly variables: Readonly<Record<string, string | Redacted.Redacted<string>>>;
	readonly databases: readonly DeployDatabase[];
	/** The queues it uses: it sends to them, and consumes those its Jobs run on. */
	readonly queues: readonly DeployBinding[];
	/** The buckets it lists. */
	readonly buckets: readonly DeployBinding[];
	/** The queues its entry's `jobs` run on. */
	readonly consumes: readonly DeployBinding[];
	/** Its entry's `schedule`: five-field cron expressions in UTC. */
	readonly crons: readonly string[];
	readonly durableObjects: readonly DeployClass[];
	readonly workflows: readonly DeployClass[];
	/** Observe's settings, when this App is Observe. */
	readonly observe: ObserveInfo | undefined;
	/** `space dev`'s port for this App, when set. */
	readonly devPort: number | undefined;
	/** A logical id unique in the Stack: `id("Worker")` is `Worker` alone, `web-Worker` among several. */
	readonly id: (name: string) => string;
	/** Makes a resource the Stack's Apps share (a queue, a database) once, by logical id. */
	readonly shared: <A, E, R>(id: string, make: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

/**
 * A **Platform**: where Apps run. `spacefn/cloudflare` and `spacefn/node`
 * export one each. It brings its Alchemy providers and default state store,
 * and turns an App's Resources into Alchemy resources.
 */
export interface Platform extends PlatformRef {
	readonly providers: () => Layer.Layer<any, never, any>;
	readonly state: () => Layer.Layer<any, never, any>;
	readonly deploy: (app: DeployApp) => Effect.Effect<{ readonly url: unknown }, any, any>;
}

export interface StackOptions {
	/** The default Platform of its Apps; `App.make`'s `platform` overrides it. */
	readonly platform: Platform;
	readonly apps: readonly App[];
	/** Where deploy state is kept. Default: the Platform's. */
	readonly state?: Layer.Layer<any, never, any>;
}

/** What `space gen` writes to `.space/<app>/infra.json` for the deploy. */
interface GeneratedInfra {
	/** The App's `entry.ts`, from the app root. */
	readonly entry: string;
	readonly folders: readonly string[];
	readonly durableObjects: readonly DeployClass[];
	readonly workflows: readonly DeployClass[];
}

const readGenerated = (out: string) =>
	Effect.try({
		try: () =>
			JSON.parse(
				readFileSync(join(process.cwd(), ".space", out, "infra.json"), "utf8"),
			) as GeneratedInfra,
		catch: () =>
			new SpaceError({
				code: "INFRA_GENERATED",
				message: `.space/${out ? `${out}/` : ""}infra.json is missing or unreadable`,
				hint: "Run space gen (space deploy and space dev run it).",
			}),
	});

const OTEL = [
	{ name: "OTEL_EXPORTER_OTLP_ENDPOINT", secret: false },
	{ name: "OTEL_EXPORTER_OTLP_HEADERS", secret: true },
];

const defaultDriver = (platform: PlatformName, db: DatabaseInfo) =>
	db.dialect === "postgres" ? "postgres" : platform === "cloudflare" ? "d1" : "libsql";

const infos = (app: App) => app[APP].uses.map((resource) => resource[INFRA]);

/** The Platforms of the Stack's Apps, once each. */
const platformsOf = (options: StackOptions): Platform[] => {
	const found = new Map<string, Platform>([[options.platform.name, options.platform]]);
	for (const app of options.apps) {
		const platform = app[APP].platform as Platform | undefined;
		if (platform && !found.has(platform.name)) found.set(platform.name, platform);
	}
	return [...found.values()];
};

/** The token Observe checks and the Apps that report to it send, when it has one. */
const observeToken = (info: ObserveInfo | undefined): EnvInfo[] =>
	info?.token ? [info.token] : [];

const deployOf = (
	stack: string,
	app: App,
	index: number,
	single: boolean,
	platform: Platform,
	shared: DeployApp["shared"],
	observeUrl: unknown,
) =>
	Effect.gen(function* () {
		const { name } = app[APP];
		const own = isObserve(app) ? app[INFRA] : undefined;
		const out = single && !own ? "" : name;
		const generated = yield* readGenerated(out);
		const used = infos(app);
		const reportsTo = used.find((info): info is ObserveInfo => info.kind === OBSERVE);
		const env = [
			...used.filter((info): info is EnvInfo => info.kind === "env"),
			...observeToken(own ?? reportsTo),
		];
		const observeDb: DeployDatabase[] = own
			? [
					{
						name: OBSERVE,
						binding: "DB_OBSERVE",
						driver: platform.name === "cloudflare" ? "d1" : "libsql",
					},
				]
			: [];
		const databases: DeployDatabase[] = [
			...observeDb,
			...used
				.filter((info): info is DatabaseInfo => info.kind === "database")
				.filter((db) => db.open !== "manual")
				.map((db) => ({
					name: db.name,
					binding: db.binding,
					driver: db.driver ?? defaultDriver(platform.name, db),
				})),
		];
		// A Postgres URL carries its password, so it is a secret; a libSQL URL is not.
		const libsql = databases.flatMap((db) =>
			db.driver === "libsql"
				? [
						{ name: `${db.binding}_URL`, secret: false },
						{ name: `${db.binding}_AUTH_TOKEN`, secret: true },
					]
				: db.driver === "postgres"
					? [{ name: `${db.binding}_URL`, secret: true }]
					: [],
		);
		const queue = (info: QueueInfo): DeployBinding => ({ name: info.name, binding: info.binding });
		const queues = [
			...new Map(
				used
					.filter((info): info is QueueInfo => info.kind === "queue")
					.map((info) => [info.name, queue(info)]),
			).values(),
		];
		const buckets = used
			.filter((info): info is BucketInfo => info.kind === "bucket")
			.map((info) => ({ name: info.name, binding: info.binding }));
		const background = yield* loadBackground(process.cwd(), generated.entry);
		const consumes = background.queues.map(queue);
		const crons = [...new Set(background.schedule.flatMap((task) => task.crons))];
		const devPort = process.env.SPACE_DEV_PORT;
		return {
			stack,
			name,
			out,
			index,
			folders: generated.folders,
			variables: {
				...variables([
					...env,
					...libsql,
					...OTEL,
					// A ClickHouse store you run: its URL holds a password.
					...(own?.store && !own.store.managed ? [{ name: own.store.variable, secret: true }] : []),
				]),
				// Observe's URL is an output of its deploy, which the Platform resolves.
				...(reportsTo && observeUrl !== undefined
					? { SPACE_OBSERVE_URL: observeUrl as string }
					: {}),
			},
			databases,
			queues,
			buckets,
			consumes,
			crons,
			durableObjects: generated.durableObjects,
			workflows: generated.workflows,
			observe: own,
			devPort: devPort ? Number(devPort) + index : undefined,
			id: (id: string) => (single && !own ? id : `${name}-${id}`),
			shared,
		} satisfies DeployApp;
	});

export const Stack = {
	/**
	 * The app's **Stack**, the default export of `infra/app.ts`: its Apps and
	 * where they run. It is an Alchemy stack, so `alchemy deploy infra/app.ts`
	 * deploys it; `space deploy` and `space dev` run that.
	 *
	 * ```ts
	 * import { Cloudflare } from "spacefn/cloudflare";
	 * export const Web = App.make("web", { uses: [Main, Greeting] });
	 * export default Stack.make("shop", { platform: Cloudflare, apps: [Web] });
	 * ```
	 */
	make: (name: string, options: StackOptions) => {
		const platforms = platformsOf(options);
		const neon = options.apps.some((app) =>
			infos(app).some(
				(info) => info.kind === "database" && (info as DatabaseInfo).driver === "neon",
			),
		);
		const providers = Layer.mergeAll(
			...(platforms.map((platform) => platform.providers()) as [Layer.Layer<any, never, any>]),
			...(neon ? [neonProviders()] : []),
		);
		const made = new Map<string, unknown>();
		const shared = <A, E, R>(id: string, make: Effect.Effect<A, E, R>) =>
			made.has(id)
				? Effect.succeed(made.get(id) as A)
				: Effect.tap(make, (value) => Effect.sync(() => made.set(id, value)));
		// Observe deploys first, so the Apps that report to it get its URL; it does not count as an App of its own.
		const single = options.apps.filter((app) => !isObserve(app)).length === 1;
		const ordered = [...options.apps.entries()].sort(
			([, a], [, b]) => Number(isObserve(b)) - Number(isObserve(a)),
		);
		const stack = Alchemy.Stack(
			name,
			{ providers, state: options.state ?? options.platform.state() } as any,
			Effect.gen(function* () {
				const urls: Record<string, unknown> = {};
				let observeUrl: unknown;
				for (const [index, app] of ordered) {
					const platform = (app[APP].platform as Platform | undefined) ?? options.platform;
					const deploy = yield* deployOf(name, app, index, single, platform, shared, observeUrl);
					const { url } = yield* platform.deploy(deploy);
					if (isObserve(app)) observeUrl = url;
					urls[single && !isObserve(app) ? "url" : app[APP].name] = url;
				}
				return urls;
			}) as Effect.Effect<Record<string, unknown>, any, any>,
		);
		const info: StackInfo = { name, platform: { name: options.platform.name }, apps: options.apps };
		return Object.assign(stack, { [STACK]: info });
	},
} as const;
