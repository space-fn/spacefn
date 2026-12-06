import { spawn, type ChildProcess } from "node:child_process";
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";

import { Cause, Effect, Exit, Fiber, Layer } from "effect";
import type { SpaceApp } from "spacefn";
import { clientPath, StaticFiles } from "spacefn/internal/runtime";

import { nodeApp, logError, type NodeApp } from "./app.ts";
import { consumeQueues } from "./queue.ts";
import { runScheduler } from "./scheduler.ts";

/** Which part of the app a process runs: `web`, `jobs` or `schedule`. Unset: web, plus the others as child processes. */
export const ROLE_VAR = "SPACE_ROLE";

export interface ServeOptions {
	/** The client build, for the entry's `staticFiles()`. Default `dist/client`. */
	readonly client?: string;
}

/** Builds the app's services (and migrates its databases); exits with a readable error if it can't. */
const start = async (app: NodeApp) => {
	try {
		await app.runtime.runPromise(Effect.void);
	} catch (error) {
		logError(error);
		process.exit(1);
	}
};

const onStop = (stop: () => Promise<void>) => {
	let stopping: Promise<void> | undefined;
	const once = () => {
		stopping ??= stop().then(
			() => process.exit(0),
			(error) => {
				logError(error);
				process.exit(1);
			},
		);
	};
	process.on("SIGTERM", once);
	process.on("SIGINT", once);
	// A child whose parent died has nobody left to answer to.
	process.on("disconnect", once);
};

/**
 * Runs `role` in a child process of this one, restarting it with backoff when
 * it exits, so a crashing consumer or job never takes the web server down.
 */
const supervise = (role: "jobs" | "schedule") => {
	let child: ChildProcess | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopping = false;
	let delay = 1_000;
	const run = () => {
		const startedAt = Date.now();
		child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
			env: { ...process.env, [ROLE_VAR]: role },
			stdio: ["inherit", "inherit", "inherit", "ipc"],
		});
		child.on("exit", (code, signal) => {
			if (stopping) return;
			if (Date.now() - startedAt > 60_000) delay = 1_000;
			console.error(
				`The ${role} process exited (${signal ?? code}); restarting in ${delay / 1000}s`,
			);
			timer = setTimeout(run, delay);
			delay = Math.min(delay * 2, 30_000);
		});
	};
	run();
	return {
		stop: () =>
			new Promise<void>((done) => {
				stopping = true;
				clearTimeout(timer);
				if (!child || child.exitCode !== null || child.signalCode !== null) return done();
				child.once("exit", () => done());
				child.kill("SIGTERM");
			}),
	};
};

/** Below the 30s a container gets to stop, with room left to close the databases. */
const DRAIN_SECONDS = 10;

/** A file of the client build, or undefined to let the app answer. Hashed `/assets/` are cached for good. */
const staticFile = async (
	root: string,
	method: string,
	url: string,
): Promise<Response | undefined> => {
	const allowed = clientPath(method, url);
	if (!allowed) return undefined;
	const path = resolve(root, `.${allowed.pathname}`);
	if (!path.startsWith(root + sep)) return undefined;
	const info = await stat(path).catch(() => undefined);
	if (!info?.isFile()) return undefined;
	const file = Bun.file(path);
	return new Response(method === "HEAD" ? null : file, {
		headers: {
			"content-type": file.type,
			"content-length": String(info.size),
			"cache-control": allowed.cacheControl,
		},
	});
};

const serveWeb = async (app: NodeApp, children: ("jobs" | "schedule")[]) => {
	await start(app);
	const { options } = app;
	const server = Bun.serve({
		port: options.port ?? Number(process.env.PORT ?? 3000),
		hostname: options.hostname ?? process.env.HOST ?? "0.0.0.0",
		// Bun's default of 10s would cut live pages, whose keepalive comes every 15s.
		idleTimeout: options.idleTimeout ?? 60,
		fetch: (request, server) => app.fetch(request, server.requestIP(request)?.address),
	});
	console.log(`${app.manifest.name} is listening on ${server.url}`);
	const supervised = children.map(supervise);
	onStop(async () => {
		// Requests in flight get this long to finish. A live page or a download
		// that never ends would otherwise keep the process up until it is killed.
		const cut = setTimeout(
			() => void server.stop(true),
			(options.drainTimeout ?? DRAIN_SECONDS) * 1000,
		);
		await Promise.all([server.stop(), ...supervised.map((child) => child.stop())]);
		clearTimeout(cut);
		await app.dispose();
	});
};

const runJobs = async (app: NodeApp, program: Effect.Effect<unknown, unknown, any>) => {
	await start(app);
	let stopping = false;
	const fiber = app.runtime.runFork(program);
	fiber.addObserver((exit) => {
		if (stopping || !Exit.isFailure(exit)) return;
		logError(Cause.squash(exit.cause));
		process.exit(1);
	});
	onStop(async () => {
		stopping = true;
		await Effect.runPromise(Fiber.interrupt(fiber));
		await app.dispose();
	});
};

/**
 * Runs `app/entry.ts` in production: what `.space/server.ts` calls. By default this
 * process serves HTTP (with the client build for `staticFiles()`) and runs the Jobs and
 * the schedule in child processes, so a slow or crashing Job never blocks a
 * request. Set `SPACE_ROLE` to `web`, `jobs` or `schedule` to run one part per
 * process or container instead. Servers that share the state database run each
 * scheduled task once between them. SIGTERM stops everything: requests get
 * `node.drainTimeout` seconds to finish, then their connections are closed.
 */
export const serve = (space: SpaceApp, options: ServeOptions = {}): Promise<void> => {
	const root = resolve(options.client ?? "dist/client");
	const app = nodeApp(
		space,
		Layer.succeed(StaticFiles, { lookup: (method, path) => staticFile(root, method, path) }),
	);
	const role = process.env[ROLE_VAR];
	switch (role) {
		case undefined:
		case "":
			return serveWeb(app, [
				...((space.options.jobs ?? []).length > 0 ? (["jobs"] as const) : []),
				...((space.options.schedule ?? []).length > 0 ? (["schedule"] as const) : []),
			]);
		case "web":
			return serveWeb(app, []);
		case "jobs":
			return runJobs(app, consumeQueues(space.options.jobs ?? []));
		case "schedule":
			return runJobs(app, runScheduler(space.options.schedule ?? []));
		default:
			console.error(`Unknown ${ROLE_VAR} "${role}". Use web, jobs or schedule.`);
			process.exit(1);
	}
};
