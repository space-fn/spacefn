// `space jobs:failed`, `jobs:retry` and `jobs:forget`: the given-up Jobs of the
// App's entry as `space` runs it (its Redis or Postgres, from .env), the way console
// commands run. With --stage on Cloudflare, those on the deployed stage's failed
// queues. And `space schedule:run`, one scheduled task run now.
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { SpaceError } from "spacefn";
import { gen } from "spacefn/internal/codegen";
import { forgetFailedJobs, listFailedJobs, retryFailedJobs } from "spacefn/internal/runtime";

import { runInApp } from "../console.ts";
import { loadInfra, pickApp } from "../load-infra.ts";
import { appFlag, envStageFlag, exitWith, loadEnvOf, report } from "./kit.ts";

const queueFlag = Flag.String("queue").pipe(
	Flag.withDescription("Only the Jobs that failed on this queue, e.g. emails"),
	Flag.optional,
);

/** What each command does on a deployed stage, with the Platform's failed queues. */
const cloud = {
	jobsFailedCommand: ({ queue }: { readonly queue: string | undefined }) => listFailedJobs(queue),
	jobsRetryCommand: retryFailedJobs,
	jobsForgetCommand: forgetFailedJobs,
};

const inApp = (
	command: keyof typeof cloud,
	{ app: appName, stage }: { app: Option.Option<string>; stage: Option.Option<string> },
	input: { readonly id?: Option.Option<string>; readonly queue: Option.Option<string> },
) =>
	Effect.gen(function* () {
		const root = process.cwd();
		yield* loadEnvOf("jobs", root, stage);
		const stack = yield* loadInfra(root);
		const app = yield* pickApp(stack, Option.getOrUndefined(appName));
		// A deployed stage's failed queues, read with the developer's own login.
		if (Option.isSome(stage) && app.platform !== "bun") {
			const queue = Option.getOrUndefined(input.queue);
			const id = input.id && Option.getOrUndefined(input.id);
			const prefix = `${stack.name}-${stage.value}-`.toLowerCase();
			// Loaded here: its Cloudflare packages are optional peers a Bun app doesn't install.
			const { cloudflareFailedJobs } = yield* Effect.promise(
				() => import("../failed-cloudflare.ts"),
			);
			return yield* cloud[command]({ id, queue }).pipe(
				Effect.provide(cloudflareFailedJobs(prefix)),
			);
		}
		yield* gen(root, "dev", stack);
		const load = `import { ${command} as command } from "spacefn/internal/runtime";`;
		const exit = yield* runInApp(root, `${app.dir}/entry.ts`, load, `${app.dir}/entry.ts`, input);
		if (!exit.ok) return yield* exitWith(exit.error);
	}).pipe(Effect.catch(report));

export const jobsFailedCommand = Command.make(
	"jobs:failed",
	{ queue: queueFlag, app: appFlag, stage: envStageFlag },
	({ queue, ...at }) => inApp("jobsFailedCommand", at, { queue }),
).pipe(
	Command.withDescription(
		"List the Jobs that were given up: in Postgres or the failed queues, or with --stage on Cloudflare the stage's failed queues",
	),
);

export const jobsRetryCommand = Command.make(
	"jobs:retry",
	{
		id: Flag.String("id").pipe(
			Flag.withDescription("The failed Job to send back, by the id jobs:failed lists"),
			Flag.optional,
		),
		queue: queueFlag,
		all: Flag.Boolean("all").pipe(
			Flag.withDescription("Every failed Job of every queue"),
			Flag.withDefault(false),
		),
		app: appFlag,
		stage: envStageFlag,
	},
	({ id, queue, all, ...at }) =>
		Option.isNone(id) && Option.isNone(queue) && !all
			? report(
					new SpaceError({
						code: "JOBS_FAILED",
						message: "space jobs:retry needs to know which failed Jobs to send back",
						hint: "Pass --id <id>, --queue <name> or --all. space jobs:failed lists them.",
					}),
				)
			: inApp("jobsRetryCommand", at, { id, queue }),
).pipe(Command.withDescription("Send given-up Jobs back to their queue, to run again"));

export const jobsForgetCommand = Command.make(
	"jobs:forget",
	{
		id: Argument.String("id").pipe(
			Argument.withDescription("The failed Job to delete, by the id jobs:failed lists"),
			Argument.optional,
		),
		queue: Flag.String("queue").pipe(
			Flag.withDescription("Every Job that failed on this queue, e.g. emails"),
			Flag.optional,
		),
		app: appFlag,
		stage: envStageFlag,
	},
	({ id, queue, ...at }) =>
		Option.isNone(id) && Option.isNone(queue)
			? report(
					new SpaceError({
						code: "JOBS_FAILED",
						message: "space jobs:forget needs to know which failed Jobs to delete",
						hint: "Pass an id, or --queue <name> for all of one queue. space jobs:failed lists them.",
					}),
				)
			: inApp("jobsForgetCommand", at, { id, queue }),
).pipe(Command.withDescription("Delete given-up Jobs for good, once they are not worth running"));

export const scheduleRunCommand = Command.make(
	"schedule:run",
	{
		task: Argument.String("task").pipe(
			Argument.withDescription("The scheduled task, by its name or its number in the list"),
			Argument.optional,
		),
		app: appFlag,
	},
	({ task, app: appName }) =>
		Effect.gen(function* () {
			const root = process.cwd();
			const stack = yield* loadInfra(root);
			const app = yield* pickApp(stack, Option.getOrUndefined(appName));
			yield* gen(root, "dev", stack);
			const load = `import { scheduleRunCommand as command } from "spacefn/internal/runtime";`;
			const exit = yield* runInApp(root, `${app.dir}/entry.ts`, load, `${app.dir}/entry.ts`, {
				task,
			});
			if (!exit.ok) return yield* exitWith(exit.error);
		}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription(
		"Run one of the App's scheduled tasks now, without its lock; with no task, list them",
	),
);
