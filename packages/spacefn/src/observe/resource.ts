// What `infra/` declares: the Observe App and Resource, and the ClickHouse store it may write to.
// Plain data and a policy function, so Bun reads it without the runtime.
import { Duration } from "effect";

import { APP, type App } from "../apps.ts";
import type { DurationInput } from "../duration.ts";
import type { EnvInfo } from "../env.ts";
import { SpaceError } from "../errors.ts";
import { INFRA, resourceInfo, type Resource, type ResourceInfo } from "../resource.ts";
import type { Check, User } from "../ui/access.ts";

export interface ClickHouseInfo<Name extends string = string> extends ResourceInfo<
	"clickhouse",
	Name
> {
	/** The env variable that holds its URL, e.g. `http://user:password@host:8123/db`. */
	readonly variable: string;
	/** Whether the Platform runs it, as a Docker container; else `variable` is set by you. */
	readonly managed: boolean;
}

/** A ClickHouse server, a **Telemetry store** Observe can use on Bun. */
export type ClickHouseResource<Name extends string = string> = Resource<ClickHouseInfo<Name>>;

const NAME = /^[a-z][a-z0-9-]*$/;

export const ClickHouse = {
	/**
	 * ```ts
	 * // infra/observe.ts: a Docker container the Bun Platform runs, or your own server
	 * export const Telemetry = ClickHouse.make("telemetry");
	 * export const Telemetry = ClickHouse.make("telemetry", { url: Env.secret("CLICKHOUSE_URL") });
	 * ```
	 */
	make: <const Name extends string>(
		name: Name,
		options: { readonly url?: Resource<EnvInfo> } = {},
	): ClickHouseResource<Name> => {
		if (!NAME.test(name))
			throw new SpaceError({
				code: "NAME_INVALID",
				message: `ClickHouse "${name}" is not a valid name`,
				hint: "Use lowercase letters, digits and -, starting with a letter (e.g. telemetry).",
				file: "infra/observe.ts",
			});
		return {
			[INFRA]: resourceInfo("clickhouse", name, {
				variable: options.url?.[INFRA].name ?? "CLICKHOUSE_URL",
				managed: options.url === undefined,
			}),
		};
	},
} as const;

/**
 * Who may open the dashboard: any signed-in user (`"authenticated"`), or one
 * a Check allows, such as `Role.has("admin")`. Needs the App's `Auth`.
 */
export type ObserveAccess = "authenticated" | { readonly authenticated: Check<User, unknown> };

export interface ObserveOptions<U extends readonly Resource[] = readonly []> {
	/**
	 * Who may open the dashboard. Observe then needs your `Auth`: write
	 * `app/observe/entry.ts` and list what it needs in `uses`.
	 */
	readonly access?: ObserveAccess;
	/**
	 * The token Apps send with their telemetry, e.g. `Env.secret("OBSERVE_TOKEN")`; without `access`,
	 * the dashboard asks for it too. Outside `space dev`, Observe takes no telemetry without it.
	 */
	readonly token?: Resource<EnvInfo>;
	/** The share of traces kept, 0 to 1. Errors and slow traces are kept at any rate. Default 1. */
	readonly sample?: number;
	/** A trace whose root span takes this long is slow, so it is kept. Default 1 second. */
	readonly slow?: DurationInput;
	/**
	 * How long raw spans, logs and metrics are kept, and the hourly rollups.
	 * Default 30 days and 1 year. On Cloudflare's Basin store `raw` is not
	 * applied yet: raw rows stay until you remove them from its R2 bucket.
	 */
	readonly retain?: { readonly raw?: DurationInput; readonly rollups?: DurationInput };
	/**
	 * Where spans, logs and metrics go outside `space dev`. Default: Basin on Cloudflare,
	 * Observe's own SQLite Database on Bun. On Bun, `ClickHouse.make` with no URL is a
	 * container the deploy runs.
	 */
	readonly store?: ClickHouseResource;
	/** Resources Observe's own code needs, with `access`: what your `Auth` reads. */
	readonly uses?: U;
}

export interface ObserveInfo extends ResourceInfo<"observe", "observe"> {
	readonly sample: number;
	readonly slowMs: number;
	readonly rawMs: number;
	readonly rollupsMs: number;
	readonly token: EnvInfo | undefined;
	/** Whether `access` is set, so its entry is the app's `app/observe/entry.ts`. */
	readonly access: boolean;
	readonly store: ClickHouseInfo | undefined;
}

/**
 * The **Observe** App and Resource. An App reports to it when its `uses`
 * lists it; the Stack runs it when its `apps` lists it.
 */
export interface Observe<U extends readonly Resource[] = readonly Resource[]>
	extends Resource<ObserveInfo>, App<"observe", U> {
	readonly access: ObserveAccess | undefined;
}

/** Observe's App name, its folder in `.space/` and its Database's name. */
export const OBSERVE = "observe";

const millis = (input: DurationInput, what: string) => {
	try {
		return Duration.toMillis(Duration.fromInputUnsafe(input));
	} catch {
		throw new SpaceError({
			code: "OBSERVE_OPTIONS",
			message: `Observe's ${what} is not a duration: ${JSON.stringify(input)}`,
			hint: 'Give a duration such as "30 days" or "1 second".',
			file: "infra/observe.ts",
		});
	}
};

export const Observe = {
	/**
	 * ```ts
	 * // infra/observe.ts
	 * export const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
	 * // infra/app.ts
	 * export const Shops = App.make("shops", { uses: [Shop, Dashboard] });
	 * export default Stack.make("mini-shopify", { platform: Bun, apps: [Shops, Dashboard] });
	 * ```
	 */
	make: <const U extends readonly Resource[] = readonly []>(
		name: typeof OBSERVE,
		options: ObserveOptions<U>,
	): Observe<U> => {
		if (!options.access && !options.token)
			throw new SpaceError({
				code: "OBSERVE_ACCESS",
				message: "Observe has neither access nor token",
				hint: 'Give token: Env.secret("OBSERVE_TOKEN"), and access: Role.has("admin") to open the dashboard with Auth.',
				file: "infra/observe.ts",
			});
		const sample = options.sample ?? 1;
		if (!(sample >= 0 && sample <= 1))
			throw new SpaceError({
				code: "OBSERVE_OPTIONS",
				message: `Observe's sample is ${sample}`,
				hint: "Give a share from 0 to 1: 1 keeps every trace, 0.1 one in ten.",
				file: "infra/observe.ts",
			});
		return {
			[INFRA]: resourceInfo(OBSERVE, name, {
				sample,
				slowMs: millis(options.slow ?? "1 second", "slow"),
				rawMs: millis(options.retain?.raw ?? "30 days", "retain.raw"),
				rollupsMs: millis(options.retain?.rollups ?? "365 days", "retain.rollups"),
				token: options.token?.[INFRA],
				access: options.access !== undefined,
				store: options.store?.[INFRA],
			}),
			[APP]: {
				name,
				routes: undefined,
				uses: (options.uses ?? []) as unknown as U,
				platform: undefined,
			},
			access: options.access,
		};
	},
} as const;

/** Whether `value` is an Observe value from `Observe.make`. */
export const isObserve = (value: unknown): value is Observe =>
	typeof value === "object" &&
	value !== null &&
	INFRA in value &&
	(value as Resource)[INFRA].kind === OBSERVE;
