/**
 * The Node **Platform**, for `infra/app.ts`: each App is a Docker container
 * built by `configs/Dockerfile`. Its runtime half is `spacefn/node/runtime`
 * (it runs on Node or Bun).
 *
 * ```ts
 * import { Node } from "spacefn/node";
 * export default Stack.make("shop", { platform: Node, apps: [Web] });
 * ```
 */
import * as Docker from "@alchemy.run/docker";
import * as Alchemy from "alchemy";
import { Duration, Effect } from "effect";
import { SpaceError } from "spacefn";

import { neonProject } from "./neon.ts";
import { megabytes, type Size } from "./size.ts";
import { bindVariables, type DeployApp, type Platform } from "./stack.ts";

const PORT = 3000;

export interface NodeOptions {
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
}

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

/** The ClickHouse server Observe writes telemetry to, unless its `store` has a URL. */
export const CLICKHOUSE_IMAGE = "clickhouse/clickhouse-server:25.8";

/**
 * Observe's Telemetry store: a ClickHouse container on a network of its own,
 * reached only by Observe's container, which gets its URL. Its tables expire
 * rows with a TTL, so the volume stays bounded.
 */
const clickhouse = (app: DeployApp, environment: Record<string, unknown>) =>
	Effect.gen(function* () {
		const store = app.observe?.store;
		if (store && !store.managed) return [];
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
		environment[store?.variable ?? "CLICKHOUSE_URL"] = "http://clickhouse:8123/default";
		return [{ name: network.name }];
	});

const deploy = (options: NodeOptions) => (app: DeployApp) =>
	Effect.gen(function* () {
		const stage = yield* Alchemy.Stage;
		// Tagged per stage, so two stages on one machine don't overwrite each other's image.
		const tag = `${app.out ? `${app.stack}-${app.name}` : app.stack}-${stage}`.toLowerCase();
		const image = yield* app.own("Image", (id) =>
			Docker.Image(id, {
				name: tag,
				skipPush: true,
				// configs/Dockerfile runs vite build; SPACE_APP picks the App among several.
				build: {
					context: ".",
					dockerfile: "configs/Dockerfile",
					...(app.out ? { args: { SPACE_APP: app.name } } : {}),
				},
			}),
		);
		// File databases, the state database and blobs.
		const data = yield* app.keep(app.own("Data", (id) => Docker.Volume(id)));
		// A Neon project's URL, as DB_<NAME>_URL; a postgres database's comes from the deploy's env.
		const environment: Record<string, any> = {
			...app.variables,
			...(yield* bindVariables(app)),
		};
		for (const db of app.databases)
			if (db.driver === "neon")
				environment[`${db.binding}_URL`] = (yield* neonProject(app, db)).connectionUri;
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
		return { url: `http://localhost:${port}` };
	});

/** Where an App's container is published, and what it may do: no capability, and read-only files unless `writable`. */
export const containerLimits = (options: NodeOptions, port: number) => ({
	ports: [{ external: `${options.host ?? "127.0.0.1"}:${port}`, internal: PORT }],
	// The App listens on a high port as the image's user, so it needs no capability.
	capDrop: ["ALL"],
	noNewPrivileges: true,
	...(options.writable
		? {}
		: { readOnlyRootFilesystem: true, tmpfs: [{ path: "/tmp", mode: 0o1777 }] }),
	...(options.memory ? { memory: `${megabytes(options.memory)}m` } : {}),
});

const make = (options: NodeOptions = {}): Platform => {
	if (options.memory) megabytes(options.memory);
	return {
		name: "node",
		providers: () => Docker.providers(),
		// Deploy state on this machine, in .alchemy/. Pass Stack.make a shared `state` to deploy from CI.
		state: () => Alchemy.localState(),
		deploy: deploy(options),
	};
};

/** The Node Platform on 127.0.0.1:3000; `Node.make({ port, host, memory })` picks another. */
export const Node: Platform & { readonly make: typeof make } = { ...make(), make };
