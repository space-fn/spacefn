/**
 * The Bun **Platform**, for `infra/app.ts`: each App is a Docker container
 * built by `configs/Dockerfile`. Its runtime half is `spacefn/bun/runtime`.
 *
 * ```ts
 * import { Bun } from "spacefn/bun";
 * export default Stack.make("shop", { platform: Bun, apps: [Web] });
 * ```
 */
import * as Docker from "@alchemy.run/docker";
import * as Alchemy from "alchemy";
import { Duration, Effect } from "effect";
import { SpaceError } from "spacefn";
import type { ClickHouseInfo } from "spacefn/internal/runtime";

import { megabytes, type Size } from "./size.ts";
import { bindVariables, type DeployApp, type Platform } from "./stack.ts";

const PORT = 3000;

export interface BunOptions {
	/** The host port of the first App; later Apps take the ports after it, in Stack order. Default 3000. */
	readonly port?: number;
	/**
	 * The host address the Apps' ports are published on. Default `"127.0.0.1"`:
	 * only this machine reaches them, for a reverse proxy that terminates TLS
	 * in front. `"0.0.0.0"` publishes them on every interface, which Docker
	 * opens past the host's firewall (ufw, firewalld).
	 */
	readonly host?: string;
	/** The most memory an App's container may use, such as `"512 MB"` or `"2 GB"`. No limit by default. */
	readonly memory?: Size;
	/**
	 * Lets the App write to its container's own files. By default they are
	 * read-only: the App writes to `/data` (the volume) and `/tmp` (in memory).
	 */
	readonly writable?: boolean;
	/**
	 * The Docker the Apps are built and run in. Default: the active Docker
	 * context of the machine that deploys. A Docker host URL, such as
	 * `"ssh://pi@raspberrypi.local"`, deploys to another machine over SSH;
	 * any other value names a context from `docker context ls`.
	 */
	readonly context?: string;
	/** The CPU the images are built for, such as `"linux/arm64"` for a Raspberry Pi. Default: the Docker host's own. */
	readonly platform?: ImagePlatform;
	/**
	 * Serves the Apps over HTTPS, in Stack order: the first App on the first
	 * domain, and so on. A Caddy container on the host's network takes ports
	 * 80 and 443, gets each domain a certificate from Let's Encrypt, and
	 * proxies it to the App's port on `127.0.0.1`. Each domain's DNS has to
	 * point at the machine. None by default: bring your own proxy.
	 */
	readonly domains?: ReadonlyArray<string>;
}

/** The CPUs an App's image can be built for. */
export type ImagePlatform = "linux/amd64" | "linux/arm64";

/** The environment that points the Docker CLI at `context`: a host URL or a context name. */
export const dockerEnvironment = (context: string | undefined): Record<string, string> => {
	if (!context) return {};
	return /^[a-z]+:\/\//.test(context) ? { DOCKER_HOST: context } : { DOCKER_CONTEXT: context };
};

/** Where a deployed App answers: the remote machine's name for a published port, else the server itself. */
export const appUrl = (options: BunOptions, port: number) => {
	const host = options.host ?? "127.0.0.1";
	const remote = options.context?.includes("://") ? new URL(options.context).hostname : undefined;
	const loopback = host === "127.0.0.1" || host === "localhost";
	return `http://${remote && !loopback ? remote : "localhost"}:${port}`;
};

/** The reverse proxy `domains` runs. */
export const CADDY_IMAGE = "caddy:2.10-alpine";

/** The Caddyfile that serves each of `domains` from the port of the App at its index. */
export const caddyfile = (options: BunOptions) =>
	(options.domains ?? [])
		.map(
			(domain, index) =>
				`${domain} {\n\treverse_proxy 127.0.0.1:${(options.port ?? PORT) + index}\n}\n`,
		)
		.join("\n");

/** The Stack's one Caddy container, for `domains`: replaced when the Caddyfile changes; its certificates stay in a volume. */
const caddy = (app: DeployApp, options: BunOptions) =>
	app.shared(
		"Caddy",
		Effect.gen(function* () {
			const data = yield* app.keep(Docker.Volume("CaddyData"));
			return yield* Docker.Container("Caddy", {
				image: CADDY_IMAGE,
				start: true,
				restart: "unless-stopped",
				// The host's network: Caddy takes 80 and 443, and reaches the Apps on 127.0.0.1.
				networkMode: "host",
				volumes: [{ hostPath: data.name, containerPath: "/data" }],
				environment: { CADDYFILE: caddyfile(options) },
				command: [
					"sh",
					"-c",
					'printf "%s" "$CADDYFILE" > /etc/caddy/Caddyfile && exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile',
				],
			});
		}),
	);

/** How long a deploy waits for a new container to answer its health check. */
const HEALTH_WAIT = Duration.seconds(90);
const HEALTH_POLL = Duration.seconds(1);

/**
 * Whether a container that was just started is serving: `"up"`, `"down"`
 * (it stopped, restarts in a loop, or fails its health check), or `"wait"`.
 * Without a health check in its image, running is all there is to see.
 */
export const containerHealth = (state: {
	readonly Status: string;
	readonly Health?: { readonly Status: string };
}): "up" | "down" | "wait" => {
	if (state.Status === "exited" || state.Status === "dead" || state.Status === "restarting")
		return "down";
	if (state.Status !== "running") return "wait";
	if (!state.Health || state.Health.Status === "healthy") return "up";
	return state.Health.Status === "unhealthy" ? "down" : "wait";
};

const notServing = (name: string, why: string) =>
	new SpaceError({
		code: "DEPLOY_UNHEALTHY",
		message: `Container ${name} ${why}`,
		hint: `Read why with: docker logs ${name}. The container was already replaced; fix it and deploy again, or deploy the last commit that worked.`,
	});

/** Fails the deploy when an App's new container doesn't come up, instead of reporting a URL that doesn't answer. */
const Serving = Alchemy.Action(
	"Space.Serving",
	Effect.gen(function* () {
		const docker = yield* Docker.Docker;
		return Effect.fn(function* (input: { readonly name: string; readonly id: string }) {
			const deadline = Date.now() + Duration.toMillis(HEALTH_WAIT);
			while (true) {
				const { State } = yield* docker.container.inspect(input.name);
				const health = containerHealth(State);
				if (health === "up") return { serving: true };
				if (health === "down")
					return yield* notServing(
						input.name,
						State.Status === "running"
							? "fails its health check (GET /up)"
							: `stopped (${State.Status})`,
					);
				if (Date.now() > deadline)
					return yield* notServing(
						input.name,
						`did not pass its health check within ${Duration.toSeconds(HEALTH_WAIT)} seconds`,
					);
				yield* Effect.sleep(HEALTH_POLL);
			}
		});
	}),
);

/** The ClickHouse server Observe writes telemetry to when its `store` is `ClickHouse.make` with no URL. */
export const CLICKHOUSE_IMAGE = "clickhouse/clickhouse-server:25.8";

/**
 * Whether the Platform runs Observe's ClickHouse. Without a `store`, Observe
 * keeps telemetry in its own SQLite Database, as a small host can afford;
 * a store with a URL is a server you run.
 */
export const runsClickHouse = (store: ClickHouseInfo | undefined): store is ClickHouseInfo =>
	store?.managed === true;

/**
 * Observe's Telemetry store, when it asks for one: a ClickHouse container on a
 * network of its own, reached only by Observe's container, which gets its URL.
 * Its tables expire rows with a TTL, so the volume stays bounded.
 */
const clickhouse = (app: DeployApp, environment: Record<string, unknown>) =>
	Effect.gen(function* () {
		const store = app.observe?.store;
		if (!runsClickHouse(store)) return [];
		const network = yield* app.own("Telemetry", (id) => Docker.Network(id, {}));
		const data = yield* app.keep(app.own("TelemetryData", (id) => Docker.Volume(id)));
		yield* app.own("ClickHouse", (id) =>
			Docker.Container(id, {
				image: CLICKHOUSE_IMAGE,
				start: true,
				restart: "unless-stopped",
				networks: [{ name: network.name, aliases: ["clickhouse"] }],
				volumes: [{ hostPath: data.name, containerPath: "/var/lib/clickhouse" }],
				// No published port: only Observe, on this network, reaches it.
				environment: { CLICKHOUSE_SKIP_USER_SETUP: "1" },
			}),
		);
		environment[store.variable] = "http://clickhouse:8123/default";
		return [{ name: network.name }];
	});

/** Build args of an App's image; each configs/Dockerfile declares them. SPACE_APP picks the App among several. */
export const imageArgs = (app: Pick<DeployApp, "name">) => ({ SPACE_APP: app.name });

const deploy = (options: BunOptions) => (app: DeployApp) =>
	Effect.gen(function* () {
		const stage = yield* Alchemy.Stage;
		// Tagged per stage, so two stages on one machine don't overwrite each other's image.
		const tag = `${app.out ? `${app.stack}-${app.name}` : app.stack}-${stage}`.toLowerCase();
		const image = yield* app.own("Image", (id) =>
			Docker.Image(id, {
				name: tag,
				skipPush: true,
				// configs/Dockerfile runs vite build.
				build: {
					context: ".",
					dockerfile: "configs/Dockerfile",
					...(options.platform ? { platform: options.platform } : {}),
					...(app.out ? { args: imageArgs(app) } : {}),
				},
			}),
		);
		// File databases, the state database and blobs.
		const data = yield* app.keep(app.own("Data", (id) => Docker.Volume(id)));
		const environment: Record<string, any> = {
			...app.variables,
			...(yield* bindVariables(app)),
		};
		const networks = app.observe ? yield* clickhouse(app, environment) : [];
		// Several Apps take the ports after the first, in Stack order.
		const port = (options.port ?? PORT) + app.index;
		const container = yield* app.own("App", (id) =>
			Docker.Container(id, {
				networks,
				image,
				start: true,
				restart: "unless-stopped",
				volumes: [{ hostPath: data.name, containerPath: "/data" }],
				// Without DB_<NAME>_URL a database is a file in /data.
				environment,
				// SIGTERM lets requests finish and hands queue messages back.
				stopTimeout: "30 seconds",
				...containerLimits(options, port),
			}),
		);
		// Runs again for each new container, whose id is new.
		yield* app.own("Serving", (id) => Serving(id, { name: container.name, id: container.id }));
		const domain = options.domains?.[app.index];
		if (options.domains?.length) yield* caddy(app, options);
		return { url: domain ? `https://${domain}` : appUrl(options, port) };
	});

/** Where an App's container is published, and what it may do: no capability, and read-only files unless `writable`. */
export const containerLimits = (options: BunOptions, port: number) => ({
	ports: [{ external: `${options.host ?? "127.0.0.1"}:${port}`, internal: PORT }],
	// The App listens on a high port as the image's user, so it needs no capability.
	capDrop: ["ALL"],
	noNewPrivileges: true,
	...(options.writable
		? {}
		: { readOnlyRootFilesystem: true, tmpfs: [{ path: "/tmp", mode: 0o1777 }] }),
	...(options.memory ? { memory: `${megabytes(options.memory)}m` } : {}),
});

const make = (options: BunOptions = {}): Platform => {
	if (options.memory) megabytes(options.memory);
	return {
		name: "bun",
		providers: () => {
			// Every Docker CLI call of the deploy, the health check's included, reads these.
			Object.assign(process.env, dockerEnvironment(options.context));
			return Docker.providers();
		},
		// Deploy state on this machine, in .alchemy/. Pass Stack.make a shared `state` to deploy from CI.
		state: () => Alchemy.localState(),
		deploy: deploy(options),
	};
};

/** The Bun Platform on 127.0.0.1:3000; `Bun.make({ port, host, memory, context, platform })` changes it. */
export const Bun: Platform & { readonly make: typeof make } = { ...make(), make };
