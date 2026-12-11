import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { passphraseEncryption } from "alchemy/State/PassphraseEncryption";
import { Effect, Layer, type Config, type Redacted } from "effect";
import { type DbDriver } from "spacefn";
import { SpaceError } from "spacefn/internal/runtime";
import type { PlatformName, PlatformRef } from "spacefn/internal/runtime";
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
	type InboxInfo,
	type MailerInfo,
	type ObserveInfo,
	type QueueInfo,
	type StackInfo,
} from "spacefn/internal/runtime";

import { workerDevPort } from "./dev.ts";
import { loadBackground } from "./load-entry.ts";
import { DEPLOYING, unreadable, variables } from "./variables.ts";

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

export interface DeployBucket extends DeployBinding {
	/** Browsers upload to it directly: the store needs a CORS rule, and R2 an S3 API token. */
	readonly directUploads: boolean;
}

/** An Inbox an App receives mail at. */
export interface DeployInbox {
	readonly name: string;
	readonly domain: string;
	readonly addresses: readonly string[];
	/** It may take over the zone's own MX records. */
	readonly apex: boolean;
	/** The bucket that keeps each mail's bytes. */
	readonly bucket: string;
}

/** A queue an App's Jobs run on. */
export interface DeployConsumer extends DeployBinding {
	/** At most this many of its Jobs at once; `undefined` is the Platform's default. */
	readonly concurrency: number | undefined;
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
	/** Its place in the Stack's `apps` (those `space dev --app` runs), from 0. */
	readonly index: number;
	/** `package.json` `imports` folders, which a deploy hashes with `app/`. */
	readonly folders: readonly string[];
	/** Its env variables, the libSQL ones of its databases and OpenTelemetry's; secrets `Redacted`. */
	readonly variables: Readonly<Record<string, string | Redacted.Redacted<string>>>;
	readonly databases: readonly DeployDatabase[];
	/** The queues it uses: it sends to them, and consumes those its Jobs run on. */
	readonly queues: readonly DeployBinding[];
	/** The buckets it lists. */
	readonly buckets: readonly DeployBucket[];
	/** The Mailers it lists: `name` is the domain each sends from. */
	readonly mailers: readonly DeployBinding[];
	/** The Inboxes it lists; each one's bucket is among `buckets`. */
	readonly inboxes: readonly DeployInbox[];
	/** The queues its entry's `jobs` run on. */
	readonly consumes: readonly DeployConsumer[];
	/** Its entry's `schedule`: five-field cron expressions in UTC. */
	readonly crons: readonly string[];
	readonly durableObjects: readonly DeployClass[];
	readonly workflows: readonly DeployClass[];
	/** Observe's settings, when this App is Observe. */
	readonly observe: ObserveInfo | undefined;
	/** The raw Alchemy resources `App.make`'s `bind` hands it, by binding name; each made once per Stack. */
	readonly bind: Readonly<Record<string, Effect.Effect<unknown, any, any>>>;
	/** `space dev`'s port for this App, when set. */
	readonly devPort: number | undefined;
	/**
	 * Makes a resource of this App alone, under a logical id that holds its
	 * name: `own("Worker", make)` calls `make("web-Worker")`. The id is the
	 * same whether the Stack has one App or several, so adding an App never
	 * replaces what the first one deployed. A Stack of one App also claims the
	 * bare id (`Worker`) spacefn gave it before, so its state moves over.
	 */
	readonly own: <A, E, R>(
		id: string,
		make: (id: string) => Effect.Effect<A, E, R>,
	) => Effect.Effect<A, E, R>;
	/**
	 * Marks a resource that holds data (a database, a bucket, a volume): on a
	 * stage the Stack `retain`s, removing it from the Stack or destroying the
	 * stage leaves it in the account.
	 */
	readonly keep: <A, E, R>(resource: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
	/** Makes a resource the Stack's Apps share (a queue, a database) once, by logical id. */
	readonly shared: <A, E, R>(id: string, make: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

/**
 * A **Platform**: where Apps run. `spacefn/cloudflare` and `spacefn/bun`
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
	/**
	 * Where deploy state is kept. Default: the Platform's. State holds every
	 * secret the Stack deploys; with `ALCHEMY_STATE_PASSPHRASE` set they are
	 * encrypted in it.
	 */
	readonly state?: Layer.Layer<any, never, any>;
	/**
	 * The stages whose data outlives the Stack: there, `space destroy` and
	 * dropping a database, bucket or Kv from `infra/` leave the resource (and
	 * what it holds) in the account, to delete by hand. Default `["prod"]`;
	 * `[]` deletes data with the Stack everywhere.
	 */
	readonly retain?: readonly string[];
}

/** The variable whose value encrypts the secrets in deploy state. Alchemy's own name for it. */
export const STATE_PASSPHRASE = "ALCHEMY_STATE_PASSPHRASE";

/**
 * Deploy state holds each secret the Stack deploys, in plaintext unless the
 * store is given a key. With the passphrase set, secrets are written
 * encrypted (AES-256-GCM); state written before is read as it is and
 * encrypted on the next deploy. Once on, every deploy needs the same value.
 */
export const encrypted = (
	state: Layer.Layer<any, never, any>,
	environment: Readonly<Record<string, string | undefined>> = process.env,
): Layer.Layer<any, any, any> =>
	environment[STATE_PASSPHRASE] ? state.pipe(Layer.provide(passphraseEncryption())) : state;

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

/** Fails a deploy that would ship an App without a variable it needs to start. */
const requireVariables = Effect.fn(function* (name: string, app: App) {
	const missing = yield* unreadable(
		app[APP].uses
			.filter((resource) => resource[INFRA].kind === "env")
			.map((resource) => ({
				name: resource[INFRA].name,
				config: (resource as unknown as { config: Config.Config<unknown> }).config,
			})),
	);
	if (missing.length > 0)
		return yield* new SpaceError({
			code: "DEPLOY_ENV_INVALID",
			message: `App ${name} can't start with these variables: ${missing
				.map(({ name, reason }) => `${name} (${reason})`)
				.join(", ")}`,
			file: "infra/env.ts",
			hint: "Set them in .env.<stage> or the environment of space deploy, or give them a default.",
		});
});

/**
 * The Platform's `own`: an id under the App's name. A Stack of one App that
 * isn't Observe also claims the bare id it had before 0.12.
 */
export const ownOf =
	(name: string, claimsBareIds: boolean): DeployApp["own"] =>
	(id, make) => {
		const resource = make(`${name}-${id}`);
		return claimsBareIds ? resource.pipe(Alchemy.renamedFrom(id)) : resource;
	};

/**
 * The bound resources as env variables, for a Platform without bindings
 * (Bun): each must give a string or an Alchemy Output of one.
 */
export const bindVariables = (app: Pick<DeployApp, "name" | "bind">) =>
	Effect.gen(function* () {
		const out: Record<string, unknown> = {};
		for (const [name, resource] of Object.entries(app.bind)) {
			const value = yield* resource;
			if (typeof value !== "string" && !Output.isOutput(value))
				return yield* new SpaceError({
					code: "DEPLOY_BIND_VALUE",
					message: `App ${app.name} binds ${name} to a resource, and its Platform takes a string`,
					file: "infra/app.ts",
					hint: `Bind what the App needs of it, such as its ARN or URL: ${name}: Effect.map(resource, (r) => r.arn).`,
				});
			out[name] = value;
		}
		return out;
	});

/** Each bound resource of the Stack, made once however many Apps bind it. */
const bindOnce = () => {
	const made = new Map<Effect.Effect<unknown, any, any>, Effect.Effect<unknown, any, any>>();
	return (bind: Readonly<Record<string, Effect.Effect<unknown, any, any>>> = {}) =>
		Object.fromEntries(
			Object.entries(bind).map(([name, resource]) => {
				if (!made.has(resource)) made.set(resource, Effect.cached(resource).pipe(Effect.runSync));
				return [name, made.get(resource)!];
			}),
		);
};

const deployOf = (
	stack: string,
	app: App,
	index: number,
	single: boolean,
	platform: Platform,
	shared: DeployApp["shared"],
	retain: boolean,
	observeUrl: unknown,
	bound: ReturnType<typeof bindOnce>,
	devPort: number | undefined,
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
		if (process.env[DEPLOYING]) yield* requireVariables(name, app);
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
		const inboxes = used
			.filter((info): info is InboxInfo => info.kind === "inbox")
			.map(({ name, domain, addresses, apex, bucket }) => ({
				name,
				domain,
				addresses,
				apex,
				bucket,
			}));
		const buckets = [
			...used
				.filter((info): info is BucketInfo => info.kind === "bucket")
				.map((info) => ({
					name: info.name,
					binding: info.binding,
					directUploads: info.directUploads,
				})),
			...used
				.filter((info): info is InboxInfo => info.kind === "inbox")
				.map((info) => ({ name: info.bucket, binding: info.bucketBinding, directUploads: false })),
		];
		const mailers = used
			.filter((info): info is MailerInfo => info.kind === "mailer")
			.map((info) => ({ name: info.domain, binding: info.binding }));
		const background = yield* loadBackground(process.cwd(), generated.entry);
		const consumes = background.queues.map((info): DeployConsumer => ({
			...queue(info),
			concurrency: info.concurrency,
		}));
		const crons = [...new Set(background.schedule.flatMap((task) => task.crons))];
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
					...(own?.store ? [{ name: own.store.variable, secret: true }] : []),
				]),
				// Observe's URL is an output of its deploy, which the Platform resolves.
				...(reportsTo && observeUrl !== undefined
					? { SPACE_OBSERVE_URL: observeUrl as string }
					: {}),
			},
			databases,
			queues,
			buckets,
			mailers,
			inboxes,
			consumes,
			crons,
			durableObjects: generated.durableObjects,
			workflows: generated.workflows,
			observe: own,
			bind: bound(app[APP].bind),
			devPort,
			own: ownOf(name, single && !own),
			keep: (resource) =>
				Effect.provideService(
					resource,
					Alchemy.RemovalPolicy.RemovalPolicy,
					retain ? "retain" : "destroy",
				),
			shared,
		} satisfies DeployApp;
	});

/**
 * The Apps the Stack runs: every one, or under `space dev --app <name>` that
 * App alone, with Observe when it reports there, as `space dev` runs one App on Bun.
 */
export const runningApps = (apps: readonly App[], only: string | undefined): readonly App[] => {
	if (only === undefined) return apps;
	const app = apps.find((other) => other[APP].name === only);
	if (!app) return apps;
	const reports = infos(app).some((info) => info.kind === OBSERVE);
	return apps.filter((other) => other === app || (reports && isObserve(other)));
};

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
		const providers = Layer.mergeAll(
			...(platforms.map((platform) => platform.providers()) as [Layer.Layer<any, never, any>]),
		);
		const made = new Map<string, unknown>();
		const shared = <A, E, R>(id: string, make: Effect.Effect<A, E, R>) =>
			made.has(id)
				? Effect.succeed(made.get(id) as A)
				: Effect.tap(make, (value) => Effect.sync(() => made.set(id, value)));
		// Observe deploys first, so the Apps that report to it get its URL; it does not count as an App of its own.
		const apps = options.apps.filter((app) => !isObserve(app));
		const single = apps.length === 1;
		// SPACE_DEV_PORT: `space dev --port` on Cloudflare (DEV_PORT in alchemy.ts).
		const asked = process.env.SPACE_DEV_PORT;
		const devPort = (app: App) =>
			process.env.ALCHEMY_DEV
				? workerDevPort(
						asked ? Number(asked) : undefined,
						apps.length,
						isObserve(app) ? undefined : apps.indexOf(app),
					)
				: undefined;
		// SPACE_DEV_APP: `space dev --app` on Cloudflare (DEV_APP in alchemy.ts).
		const running = runningApps(options.apps, process.env.SPACE_DEV_APP);
		const ordered = [...running.entries()].sort(
			([, a], [, b]) => Number(isObserve(b)) - Number(isObserve(a)),
		);
		const stack = Alchemy.Stack(
			name,
			{ providers, state: encrypted(options.state ?? options.platform.state()) } as any,
			Effect.gen(function* () {
				const retain = (options.retain ?? ["prod"]).includes(yield* Alchemy.Stage);
				const urls: Record<string, unknown> = {};
				const bound = bindOnce();
				let observeUrl: unknown;
				for (const [index, app] of ordered) {
					const platform = (app[APP].platform as Platform | undefined) ?? options.platform;
					const deploy = yield* deployOf(
						name,
						app,
						index,
						single,
						platform,
						shared,
						retain,
						observeUrl,
						bound,
						devPort(app),
					);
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
