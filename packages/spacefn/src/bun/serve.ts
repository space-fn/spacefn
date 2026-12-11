import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { Effect, Exit, Fiber, Layer } from "effect";
import type { SpaceApp } from "spacefn";
import { closeChannels, logInfo, StaticFiles, toSeconds } from "spacefn/internal/runtime";

import { bunApp, type BunApp } from "./app.ts";
import { bunServer, nodeServer } from "./http.ts";
import { consumeQueues } from "./queue.ts";
import { runScheduler } from "./scheduler.ts";
import { staticFile } from "./static.ts";

/**
 * Which part of the app a process runs: `web`, `jobs`, `schedule`, or `work` (the Jobs
 * and the schedule together). Unset: web, plus the others as child processes, or in
 * this one when there is no `REDIS_URL` for them to share.
 */
export const ROLE_VAR = "SPACE_ROLE";

export interface ServeOptions {
	/** The client build, for the entry's `Middleware.staticFiles()`. Default `dist/client`. */
	readonly client?: string;
}

/** Builds the app's services (and migrates its databases); exits with a readable error if it can't. */
const start = async (app: BunApp) => {
	try {
		await app.runtime.runPromise(Effect.void);
	} catch (error) {
		app.logError("The App didn't start", error);
		process.exit(1);
	}
};

const onStop = (app: BunApp, stop: () => Promise<void>) => {
	let stopping: Promise<void> | undefined;
	const once = () => {
		stopping ??= stop().then(
			() => process.exit(0),
			(error) => {
				app.logError("The App didn't stop cleanly", error);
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
const DRAIN = "10 seconds";

const serveWeb = async (app: BunApp, children: ("jobs" | "schedule")[], work?: Work) => {
	await start(app);
	const working = work && startWork(app, work);
	const { options } = app;
	const server = await (typeof Bun === "undefined" ? nodeServer : bunServer)({
		port: options.port ?? Number(process.env.PORT ?? 3000),
		// IPv6 and IPv4 alike: Laravel Cloud's proxy reaches the app over either.
		hostname: options.hostname ?? process.env.HOST ?? "::",
		// Bun's default of 10s would cut live pages, whose keepalive comes every 15s.
		idleTimeout: toSeconds(options.idleTimeout ?? "60 seconds"),
		fetch: app.fetch,
	});
	logInfo(`${app.manifest.name} is listening on ${server.url}`);
	const supervised = children.map(supervise);
	onStop(app, async () => {
		// Live Channel streams end now, so their clients move to a server that stays up.
		closeChannels();
		// Requests in flight get this long to finish. A live page or a download
		// that never ends would otherwise keep the process up until it is killed.
		const cut = setTimeout(
			() => void server.stop(true),
			toSeconds(options.drainTimeout ?? DRAIN) * 1000,
		);
		await Promise.all([server.stop(), ...supervised.map((child) => child.stop()), working?.()]);
		clearTimeout(cut);
		await app.dispose();
	});
};

/** The Jobs, the schedule or both: runs until `stop` completes. */
type Work = (stop: Effect.Effect<void>) => Effect.Effect<unknown, unknown, any>;

/**
 * Starts `work`, and gives what stops it: `work` is told to stop (its `stop`
 * completes), and what is running gets `drainTimeout` to finish, as requests do,
 * before it is interrupted.
 */
const startWork = (app: BunApp, work: Work) => {
	let stopping = false;
	let stopNow = () => {};
	const stopped = new Promise<void>((resolve) => void (stopNow = resolve));
	const fiber = app.runtime.runFork(work(Effect.promise(() => stopped)));
	fiber.addObserver((exit) => {
		if (stopping || !Exit.isFailure(exit)) return;
		app.logError("Jobs and schedule stopped", exit.cause);
		process.exit(1);
	});
	return async () => {
		stopping = true;
		stopNow();
		const cut = setTimeout(
			() => void Effect.runPromise(Fiber.interrupt(fiber)),
			toSeconds(app.options.drainTimeout ?? DRAIN) * 1000,
		);
		await Effect.runPromise(Fiber.await(fiber));
		clearTimeout(cut);
	};
};

/** Runs `work` alone in this process until SIGTERM. */
const runWork = async (app: BunApp, work: Work) => {
	await start(app);
	const stop = startWork(app, work);
	onStop(app, async () => {
		await stop();
		await app.dispose();
	});
};

/**
 * Runs `app/entry.ts` in production: what `.space/server.ts` calls. By default this
 * process serves HTTP (with the client build for `Middleware.staticFiles()`) and runs the Jobs and
 * the schedule in child processes, so a slow or crashing Job never blocks a
 * request; without `REDIS_URL` they run in this process instead, since their queues
 * and locks live in its memory. Set `SPACE_ROLE` to `web`, `jobs`, `schedule` or
 * `work` (the Jobs and the schedule) to run one part per process or container
 * instead. Servers that share a Redis run each scheduled task once between them. SIGTERM stops everything: requests, the
 * Job in hand and running scheduled tasks get `node.drainTimeout` seconds to
 * finish, then connections are closed and what still runs is interrupted (a
 * Job goes back on its queue). It runs under `bun` (on `Bun.serve`) or
 * `node` (on `node:http`) alike. Both read `.env` from the working directory,
 * under what the environment already sets.
 */
export const serve = (space: SpaceApp, options: ServeOptions = {}): Promise<void> => {
	// Bun loads it itself.
	if (typeof Bun === "undefined" && existsSync(".env")) process.loadEnvFile(".env");
	const root = resolve(options.client ?? "dist/client");
	const app = bunApp(
		space,
		Layer.succeed(StaticFiles, {
			lookup: (method, path, headers) => staticFile(root, method, path, headers),
		}),
	);
	const jobs: Work = (stop) => consumeQueues(space.options.jobs ?? [], stop);
	const schedule: Work = (stop) => runScheduler(space.options.schedule ?? [], stop);
	const both: Work = (stop) => Effect.all([jobs(stop), schedule(stop)], { concurrency: 2 });
	const role = process.env[ROLE_VAR];
	switch (role) {
		case undefined:
		case "": {
			const roles = [
				...((space.options.jobs ?? []).length > 0 ? (["jobs"] as const) : []),
				...((space.options.schedule ?? []).length > 0 ? (["schedule"] as const) : []),
			];
			// Nothing to share the queues and locks through: they stay in this process.
			if (roles.length > 0 && !process.env.REDIS_URL) return serveWeb(app, [], both);
			return serveWeb(app, roles);
		}
		case "web":
			if (!process.env.REDIS_URL)
				console.warn(
					`REDIS_URL is unset, so the queues, Kv, Lock, RateLimitStore and Bus live in this process's memory: a ${ROLE_VAR}=jobs, schedule or work process can't reach them. Set REDIS_URL.`,
				);
			return serveWeb(app, []);
		case "jobs":
			return runWork(app, jobs);
		case "schedule":
			return runWork(app, schedule);
		case "work":
			return runWork(app, both);
		default:
			console.error(`Unknown ${ROLE_VAR} "${role}". Use web, jobs, schedule or work.`);
			process.exit(1);
	}
};
