/**
 * The Cloudflare **Platform**, for `infra/app.ts`: each App is a Worker, built
 * by Vite. Its runtime half is `spacefn/cloudflare/runtime`.
 *
 * ```ts
 * import { App, Cloudflare, Stack } from "spacefn/cloudflare";
 * export default Stack.make("shop", { platform: Cloudflare, apps: [Web] });
 * ```
 *
 * `Cloudflare.make({ domain, workersDev, compatibilityDate, waf })` is the
 * same Platform on your own domain.
 */
import * as CF from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Effect, Redacted } from "effect";
import { SpaceError } from "spacefn/internal/runtime";
import {
	BASIN_BINDINGS,
	BASIN_FIELDS,
	BASIN_NAMESPACE,
	BASIN_VARIABLES,
	bucketUploadsBinding,
	cloudflareCron,
	failedQueue,
	queueBinding,
} from "spacefn/internal/runtime";

import { cloudflareProviders, PullConsumer } from "./cloudflare-pull.ts";
import { megabytes, type Size } from "./size.ts";
import type { DeployApp, Platform } from "./stack.ts";

/** 14 days, the longest Cloudflare keeps a message: a failed Job is gone after that. */
const FAILED_RETENTION_SECONDS = 14 * 24 * 60 * 60;

/** What `Cloudflare.make` takes: how the Apps' Workers are reached and which runtime they run on. */
export interface CloudflareDeployOptions {
	/**
	 * The hostname the Worker answers on, such as `"shop.example.com"`. Its zone
	 * must already be in the Cloudflare account; the DNS record and certificate
	 * are made for it. Left out, domains set in the dashboard are kept as they
	 * are. One Worker per hostname: with several Apps, give each its own with
	 * `App.make(name, { platform: Cloudflare.make({ domain }) })`.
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
	/**
	 * Block bot probes on `domain` with a WAF custom rule: `true` for
	 * {@link BOT_PROBES}, or {@link CloudflareWaf} to add your own. Needs
	 * `domain`. It owns the zone's custom firewall rules: a deploy replaces
	 * those made in the dashboard or by another Stack.
	 */
	readonly waf?: boolean | CloudflareWaf;
	/**
	 * The memory each Worker needs. A Worker has 128 MB, which can't be
	 * raised: more than `"128 MB"` is an error rather than a Worker that runs
	 * out of memory.
	 */
	readonly memory?: Size;
}

/** The memory of a Worker, in MB. */
export const WORKER_MEMORY = 128;

/** The WAF rules `Cloudflare.make({ waf })` blocks, all on the App's `domain` only. */
export interface CloudflareWaf {
	/** `false` leaves out {@link BOT_PROBES}. On by default. */
	readonly probes?: boolean;
	/** More URI wildcards to block, case-insensitive, such as `"/admin*"` or `"*.asp"`. */
	readonly paths?: readonly string[];
	/** Rule expressions in Cloudflare's Rules language, such as `ip.src.country eq "XX"`, each blocked. */
	readonly rules?: readonly string[];
}

/**
 * The paths bots probe for (PHP, WordPress, leaked secrets and configs), as
 * URI wildcards. No bare `*config*`, which would block pages like `/reference/config`.
 */
export const BOT_PROBES = [
	"*.php*",
	"*.env",
	"*.aws*",
	"/wp*",
	"/vendor*",
	"/function*",
	"/.git*",
	"/.svn*",
	"/cgi-bin*",
	"/phpmyadmin*",
	"*/.config*",
	"*/config.json",
	"*/config.yml",
	"*/config.yaml",
] as const;

/** The compatibility date spacefn is tested on. Raised with spacefn's own releases. */
export const COMPATIBILITY_DATE = "2026-11-17";

/** The Worker's own settings from the options. `space dev` runs on localhost, with no domain. */
export const workerSettings = (options: CloudflareDeployOptions, dev: boolean) => ({
	compatibility: { date: options.compatibilityDate ?? COMPATIBILITY_DATE },
	...(options.domain !== undefined && !dev ? { domain: options.domain } : {}),
	...(options.workersDev !== undefined && !dev ? { workersDev: options.workersDev } : {}),
});

/** The WAF custom rules from the options, each scoped to `domain`. None without `waf`, or in `space dev`. */
export const wafRules = (options: CloudflareDeployOptions, dev: boolean) => {
	const waf = options.waf === true ? {} : options.waf;
	if (!waf || dev) return Effect.succeed([]);
	if (options.domain === undefined)
		return Effect.fail(
			new SpaceError({
				code: "DEPLOY_WAF_DOMAIN",
				message: "Cloudflare.make({ waf }) has no domain to protect",
				file: "infra/app.ts",
				hint: 'Set the App\'s domain too: Cloudflare.make({ domain: "example.com", waf: true }).',
			}),
		);
	const paths = [...(waf.probes === false ? [] : BOT_PROBES), ...(waf.paths ?? [])];
	const rules = [
		...(paths.length === 0
			? []
			: [
					{
						description: "Block bot probes",
						expression: paths.map((path) => `(http.request.uri wildcard r"${path}")`).join(" or "),
					},
				]),
		...(waf.rules ?? []).map((expression, index) => ({
			description: `Block rule ${index + 1}`,
			expression,
		})),
	];
	return Effect.succeed(
		rules.map(({ description, expression }) => ({
			description,
			expression: `http.host eq "${options.domain}" and (${expression})`,
			action: "block" as const,
		})),
	);
};

/**
 * A zone has one list of custom firewall rules, and each App's WAF replaces it:
 * a second App of the Stack with a WAF on the same zone stops the deploy.
 */
export const oneWafPerZone = (zone: string, first: string, app: string) =>
	first === app
		? Effect.void
		: Effect.fail(
				new SpaceError({
					code: "DEPLOY_WAF_SHARED",
					message: `Apps ${first} and ${app} would both own the WAF rules of zone ${zone}`,
					file: "infra/app.ts",
					hint: "Set waf on one of them: a zone's custom firewall rules are one list, and each deploy replaces it.",
				}),
			);

/**
 * Email Routing for each Inbox: on in its zone, on its subdomain, and a rule
 * per address that hands the mail to `workerName`. The zone itself only with
 * `apex`, since its MX records then take all of the domain's mail.
 */
const inboxRouting = (app: DeployApp, workerName: Output.Output<string>) =>
	Effect.forEach(app.inboxes, ({ name, domain, addresses, apex }) =>
		Effect.gen(function* () {
			const zone = yield* zoneOf(domain);
			if (zone.name === domain && !apex)
				return yield* new SpaceError({
					code: "DEPLOY_INBOX_APEX",
					message: `Inbox ${name} would take every mail of ${domain}: it is the zone itself`,
					file: "infra/",
					hint: `Receive on a subdomain such as in.${domain}, or pass apex: true to Inbox.make if no one else gets mail at ${domain}.`,
				});
			yield* app.shared(
				`EMAIL_ROUTING_${zone.id}`,
				CF.Email.Routing(`EMAIL_ROUTING_${zone.id}`, { zone: { zoneId: zone.id } }),
			);
			if (zone.name !== domain)
				yield* app.shared(
					`EMAIL_ROUTING_${domain}`,
					CF.Email.RoutingSubdomain(`EMAIL_ROUTING_${domain}`, { zoneId: zone.id, name: domain }),
				);
			for (const address of addresses)
				yield* app.own(`Inbox-${name}-${address.replace(/[^a-z0-9]/g, "-")}`, (id) =>
					CF.Email.Rule(id, {
						zone: { zoneId: zone.id },
						name: `${app.stack} ${name}: ${address}`,
						matchers: [{ type: "literal", field: "to", value: address }],
						actions: [{ type: "worker", value: [workerName] }],
					}),
				);
		}),
	);

/** The zone `domain` is in: the domain itself or its closest parent in the account. */
const zoneOf = (domain: string) =>
	Effect.gen(function* () {
		const { accountId } = yield* yield* CF.CloudflareEnvironment;
		for (const name of CF.Zone.zoneNameCandidates(domain)) {
			const zone = yield* CF.Zone.findZoneByName({ accountId, name });
			if (zone) return zone;
		}
		return yield* new SpaceError({
			code: "DEPLOY_ZONE_MISSING",
			message: `No zone in the Cloudflare account holds ${domain}`,
			file: "infra/app.ts",
			hint: "Add the domain's zone to the account in the Cloudflare dashboard first.",
		});
	});

/**
 * Lets browsers PUT a presigned upload from any origin: each PUT carries a
 * signature for one key, type and size, so the origin adds nothing to check.
 */
const R2_UPLOAD_CORS = [
	{
		allowedMethods: ["PUT" as const],
		allowedOrigins: ["*"],
		allowedHeaders: ["content-type"],
		maxAgeSeconds: 3600,
	},
];

/** A bound resource named as one of spacefn's bindings would take its place in the Worker's env: the deploy stops. */
export const reservedBindings = (
	app: string,
	bind: Readonly<Record<string, unknown>>,
	bindings: Readonly<Record<string, unknown>>,
) => {
	const taken = Object.keys(bind).filter((name) => name in bindings);
	return taken.length === 0
		? Effect.void
		: Effect.fail(
				new SpaceError({
					code: "DEPLOY_BIND_RESERVED",
					message: `App ${app} binds resources under names spacefn's bindings use: ${taken.join(", ")}`,
					file: "infra/app.ts",
					hint: "Give each another name in App.make's bind.",
				}),
			);
};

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
						hint: "Give each App its own: App.make(name, { platform: Cloudflare.make({ domain }) }), and leave the domain off the Stack's Platform.",
					}),
				);
	};
};

const deploy = (options: CloudflareDeployOptions) => {
	const claim = oneAppPerDomain(options.domain);
	return (app: DeployApp) => deployApp(options, app, claim);
};

/** A Hyperdrive origin from a `postgres://user:password@host:port/db?sslmode=` URL. */
export const postgresOrigin = (url: string): CF.Hyperdrive.DevOrigin => {
	const { protocol, hostname, port, pathname, username, password, searchParams } = new URL(url);
	const sslmode = searchParams.get("sslmode");
	return {
		scheme: protocol === "postgresql:" ? "postgresql" : "postgres",
		host: hostname,
		...(port ? { port: Number(port) } : {}),
		database: decodeURIComponent(pathname.slice(1)),
		user: decodeURIComponent(username),
		password: Redacted.make(decodeURIComponent(password)),
		...(sslmode ? { sslmode: sslmode as NonNullable<CF.Hyperdrive.DevOrigin["sslmode"]> } : {}),
	};
};

const deployApp = (
	options: CloudflareDeployOptions,
	app: DeployApp,
	claim: ReturnType<typeof oneAppPerDomain>,
) =>
	Effect.gen(function* () {
		yield* claim(app.name);
		const rules = yield* wafRules(options, Boolean(process.env.ALCHEMY_DEV));
		const stage = yield* Alchemy.Stage;
		const bindings: Record<string, any> = {
			// Kv and Blob. R2 must be enabled on the account. Buckets are emptied first when destroyed,
			// since R2 won't delete one with files in it; retained stages never destroy them.
			KV: yield* app.shared("KV", app.keep(CF.KV.Namespace("KV"))),
			BLOB: yield* app.shared("BLOB", app.keep(CF.R2.Bucket("BLOB", { forceDestroy: true }))),
			// The Durable Objects behind Bus and RateLimitStore.
			SPACE_BUS: CF.DurableObject("SpaceBus"),
			SPACE_RATE_LIMITER: CF.DurableObject("SpaceRateLimiter"),
			// One object per Lock key.
			SPACE_LOCK: CF.DurableObject("SpaceLock"),
		};

		for (const db of app.databases)
			if (db.driver === "d1")
				bindings[db.binding] = yield* app.shared(db.binding, app.keep(CF.D1.Database(db.binding)));
			else if (db.driver === "postgres") {
				// A Worker can't keep a pool, so Hyperdrive pools and caches its connections to the URL's server.
				const url = app.variables[`${db.binding}_URL`];
				if (url === undefined) continue;
				const origin = postgresOrigin(Redacted.isRedacted(url) ? Redacted.value(url) : url);
				bindings[db.binding] = yield* app.shared(
					`${db.binding}_HYPERDRIVE`,
					CF.Hyperdrive.Connection(`${db.binding}_HYPERDRIVE`, { origin, dev: origin }),
				);
			}

		// One R2 bucket per bucket Resource, bound only to the Apps that list it. One that takes
		// direct uploads lets browsers PUT to it, and the App signs those with an S3 API token.
		for (const { binding, directUploads } of app.buckets) {
			const bucket = yield* app.shared(
				binding,
				app.keep(
					CF.R2.Bucket(binding, {
						forceDestroy: true,
						...(directUploads ? { cors: R2_UPLOAD_CORS } : {}),
					}),
				),
			);
			bindings[binding] = bucket;
			if (directUploads)
				bindings[bucketUploadsBinding(binding)] = CF.R2.S3Credentials(bucket, { access: "write" });
		}
		// What resizes an Attachment's Variants.
		if (app.buckets.length > 0) bindings.IMAGES = CF.Images.Images("IMAGES");

		// A Mailer is a `send_email` binding, from a sending subdomain set up in its zone.
		for (const { name: domain, binding } of app.mailers) {
			if (!process.env.ALCHEMY_DEV)
				yield* app.shared(
					`${binding}_SENDING`,
					Effect.flatMap(zoneOf(domain), (zone) =>
						CF.Email.SendingSubdomain(`${binding}_SENDING`, { zoneId: zone.id, name: domain }),
					),
				);
			bindings[binding] = yield* CF.Email.SendEmail(binding);
		}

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
		// Kept as long as Cloudflare keeps a message, and pulled only by `space jobs:failed`.
		for (const { name } of app.consumes) {
			const failed = queueBinding(failedQueue(name));
			const queue = yield* app.shared(
				failed,
				CF.Queues.Queue(failed, {
					name: prefix + failedQueue(name),
					messageRetentionPeriod: FAILED_RETENTION_SECONDS,
				}),
			);
			bindings[failed] = queue;
			if (!process.env.ALCHEMY_DEV)
				yield* app.shared(
					`${failed}_PULL`,
					PullConsumer(`${failed}_PULL`, { queueId: queue.queueId }),
				);
		}

		for (const { className, binding } of app.durableObjects)
			bindings[binding] = CF.DurableObject(className);
		for (const { className, binding } of app.workflows)
			bindings[binding] = CF.Workflow(className, { className });

		// Observe on Cloudflare writes to Basin, unless it has a ClickHouse store. `space dev` keeps its Database.
		if (app.observe && app.observe.store === undefined && !process.env.ALCHEMY_DEV)
			Object.assign(bindings, yield* observeBasin(app));

		yield* reservedBindings(app.name, app.bind, bindings);
		for (const [name, resource] of Object.entries(app.bind)) bindings[name] = yield* resource;

		// A Postgres URL reaches the Worker as its Hyperdrive binding, so the password stays out of its env.
		const variables = Object.fromEntries(
			Object.entries(app.variables).filter(
				([name]) =>
					!app.databases.some((db) => db.driver === "postgres" && name === `${db.binding}_URL`),
			),
		);
		yield* shadowedBindings(app.name, variables, bindings);
		Object.assign(bindings, variables);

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

		for (const { name, binding, concurrency } of app.consumes)
			yield* app.own(`${binding}_CONSUMER`, (id) =>
				CF.Queues.Consumer(id, {
					queueId: queues.get(binding)!.queueId,
					scriptName: worker.workerName,
					// Each Job's tries and backoff decide its retries; this only stops a runaway,
					// which ends in the failed queue too.
					deadLetterQueue: prefix + failedQueue(name),
					// Batches of it at once; each batch runs its messages one after another.
					settings: {
						maxRetries: 100,
						...(concurrency === undefined ? {} : { maxConcurrency: concurrency }),
					},
				}),
			);

		if (!process.env.ALCHEMY_DEV) yield* inboxRouting(app, worker.workerName);

		if (rules.length > 0) {
			const zone = yield* zoneOf(options.domain!);
			const first = yield* app.shared(`WAF_${zone.id}`, Effect.succeed(app.name));
			yield* oneWafPerZone(zone.name, first, app.name);
			yield* app.own("Waf", (id) =>
				CF.Ruleset.Ruleset(id, {
					zone: CF.Zone.Zone.lookup({ zoneId: zone.id }),
					phase: "http_request_firewall_custom",
					rules,
				}),
			);
		}

		return { url: worker.url };
	});

/** An account token that may do what `permissionGroups` name, on every resource of the account. */
const accountToken = (
	id: string,
	accountId: string,
	permissionGroups: CF.ApiToken.Policy["permissionGroups"],
) =>
	CF.ApiToken.AccountApiToken(id, {
		policies: [
			{
				effect: "allow",
				permissionGroups,
				resources: { [`com.cloudflare.api.account.${accountId}`]: "*" },
			},
		],
	});

/**
 * Observe's Basin store: an R2 bucket with its Data Catalog, and per table a
 * stream the Worker sends rows to, a sink that writes them to an Iceberg
 * table, and the pipeline between them. Returns the Worker's bindings and
 * the variables it reads the tables with over R2 SQL.
 */
const observeBasin = (app: DeployApp) =>
	Effect.gen(function* () {
		const { accountId } = yield* yield* CF.CloudflareEnvironment;
		// Emptied first when destroyed, since R2 won't delete a bucket with files in it. Retained
		// stages never destroy it. The sinks leave multipart uploads open, which only an API token
		// can abort on destroy, so R2 aborts them itself after a day.
		const bucket = yield* app.keep(
			CF.R2.Bucket("OBSERVE_BUCKET", {
				forceDestroy: true,
				lifecycleRules: [
					{
						id: "abort-stale-uploads",
						abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 60 * 60 * 24 } },
					},
				],
			}),
		);
		const catalog = yield* CF.R2.DataCatalog("OBSERVE_CATALOG", { bucket });
		// The sinks write Parquet files and commit them to the catalog; the Worker only reads.
		const write = yield* accountToken("OBSERVE_SINK_TOKEN", accountId, [
			"Workers R2 Data Catalog Write",
			"Workers R2 Storage Write",
		]);
		const read = yield* accountToken("OBSERVE_READ_TOKEN", accountId, [
			"Workers R2 SQL Read",
			"Workers R2 Data Catalog Read",
			"Workers R2 Storage Read",
		]);
		const bindings: Record<string, unknown> = {
			[BASIN_VARIABLES.account]: accountId,
			[BASIN_VARIABLES.bucket]: bucket.bucketName,
			[BASIN_VARIABLES.token]: read.value,
			[BASIN_VARIABLES.namespace]: BASIN_NAMESPACE,
		};
		for (const table of Object.keys(BASIN_BINDINGS) as (keyof typeof BASIN_BINDINGS)[]) {
			const id = `OBSERVE_${table.toUpperCase()}`;
			const stream = yield* CF.Pipelines.Stream(`${id}_STREAM`, {
				schema: { fields: BASIN_FIELDS[table].map((field) => ({ ...field })) },
			});
			const sink = yield* CF.Pipelines.Sink(`${id}_SINK`, {
				type: "r2_data_catalog",
				catalog,
				table: { namespace: BASIN_NAMESPACE, name: table },
				token: write.value,
			});
			yield* CF.Pipelines.Pipeline(`${id}_PIPELINE`, {
				sql: Output.interpolate`INSERT INTO ${sink.name} SELECT * FROM ${stream.name}`,
			});
			bindings[BASIN_BINDINGS[table]] = stream;
		}
		return bindings;
	});

const make = (options: CloudflareDeployOptions = {}): Platform => {
	if (options.memory && megabytes(options.memory) > WORKER_MEMORY)
		throw new Error(
			`Cloudflare.make({ memory: "${options.memory}" }): a Worker has ${WORKER_MEMORY} MB, which can't be raised.`,
		);
	return {
		name: "cloudflare",
		providers: cloudflareProviders,
		// Deploy state in the Cloudflare account, so CI and other machines share it. Local under `space dev`.
		state: () => (process.env.ALCHEMY_DEV ? Alchemy.localState() : CF.state()),
		deploy: deploy(options),
	};
};

export const Cloudflare: Platform & {
	/**
	 * The Platform with a domain, without `workers.dev`, on another
	 * compatibility date, or behind a WAF rule that blocks bot probes:
	 *
	 * ```ts
	 * platform: Cloudflare.make({ domain: "shop.example.com", workersDev: false, waf: true })
	 * ```
	 */
	readonly make: typeof make;
} = { ...make(), make };

// A Bun app is one App, its Resources in config/ (ADR 0006): App, its `uses` and the Stack are Cloudflare's.
export {
	App,
	type AppDefinition,
	type AppRequirements,
	type MissingResources,
	type PlatformName,
	type PlatformRef,
	type RequirementsOf,
	type UnlistedResources,
} from "spacefn/internal/runtime";
export {
	Stack,
	type DeployApp,
	type DeployBinding,
	type DeployClass,
	type DeployDatabase,
	type Platform,
	type StackOptions,
} from "./stack.ts";
export type { Size } from "./size.ts";
export { variables, type Variable, type VariableList } from "./variables.ts";
