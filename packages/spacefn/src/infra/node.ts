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
import { Effect } from "effect";

import { neonProject } from "./neon.ts";
import type { DeployApp, Platform } from "./stack.ts";

const PORT = 3000;

export interface NodeOptions {
	/** The host port of the first App; later Apps take the ports after it, in Stack order. Default 3000. */
	readonly port?: number;
}

const deploy = (options: NodeOptions) => (app: DeployApp) =>
	Effect.gen(function* () {
		const image = yield* Docker.Image(app.id("Image"), {
			name: app.out ? `${app.stack}-${app.name}` : app.stack,
			skipPush: true,
			// configs/Dockerfile runs vite build; SPACE_APP picks the App among several.
			build: {
				context: ".",
				dockerfile: "configs/Dockerfile",
				...(app.out ? { args: { SPACE_APP: app.name } } : {}),
			},
		});
		// File databases, the state database and blobs.
		const data = yield* Docker.Volume(app.id("Data"));
		// A Neon project's URL, as DB_<NAME>_URL; a postgres database's comes from the deploy's env.
		const environment: Record<string, any> = { ...app.variables };
		for (const db of app.databases)
			if (db.driver === "neon")
				environment[`${db.binding}_URL`] = (yield* neonProject(app, db)).connectionUri;
		// Several Apps take the ports after the first, in Stack order.
		const port = (options.port ?? PORT) + app.index;
		yield* Docker.Container(app.id("App"), {
			image,
			start: true,
			restart: "unless-stopped",
			ports: [{ external: port, internal: PORT }],
			volumes: [{ hostPath: data.name, containerPath: "/data" }],
			// Without DB_<NAME>_URL a database is a file in /data.
			environment,
			// SIGTERM lets requests finish and hands queue messages back.
			stopTimeout: "30 seconds",
		});
		return { url: `http://localhost:${port}` };
	});

const make = (options: NodeOptions = {}): Platform => ({
	name: "node",
	providers: () => Docker.providers(),
	// Deploy state on this machine, in .alchemy/. Pass Stack.make a shared `state` to deploy from CI.
	state: () => Alchemy.localState(),
	deploy: deploy(options),
});

/** The Node Platform on port 3000; `Node.make({ port })` picks another. */
export const Node: Platform & { readonly make: typeof make } = { ...make(), make };
