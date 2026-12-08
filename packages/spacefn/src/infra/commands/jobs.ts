// `space jobs:failed` and `jobs:retry`: the given-up Jobs on the state database
// of the App's entry as `space` runs it, the way console commands run. With
// --stage on Cloudflare, those on the deployed stage's failed queues.
import { Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { SpaceError } from "spacefn";
import { gen } from "spacefn/internal/codegen";
import { listFailedJobs, retryFailedJobs } from "spacefn/internal/runtime";

import { runInApp } from "../console.ts";
import { cloudflareFailedJobs } from "../failed-cloudflare.ts";
import { loadInfra, pickApp } from "../load-infra.ts";
import { appFlag, envStageFlag, exitWith, loadEnvOf, report } from "./kit.ts";

const queueFlag = Flag.String("queue").pipe(
	Flag.withDescription("Only the Jobs that failed on this queue, e.g. emails"),
	Flag.optional,
);

const inApp = (
	command: "jobsFailedCommand" | "jobsRetryCommand",
	{ app: appName, stage }: { app: Option.Option<string>; stage: Option.Option<string> },
	input: { readonly id?: Option.Option<string>; readonly queue: Option.Option<string> },
) =>
	Effect.gen(function* () {
		const root = process.cwd();
		yield* loadEnvOf("jobs", root, stage);
		const stack = yield* loadInfra(root);
		const app = yield* pickApp(stack, Option.getOrUndefined(appName));
		if (Option.isSome(stage) && app.platform === "cloudflare") {
			const queue = Option.getOrUndefined(input.queue);
			const id = input.id && Option.getOrUndefined(input.id);
			return yield* (
				command === "jobsFailedCommand" ? listFailedJobs(queue) : retryFailedJobs({ id, queue })
			).pipe(Effect.provide(cloudflareFailedJobs(`${stack.name}-${stage.value}-`.toLowerCase())));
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
		"List the Jobs that were given up: on the state database, or with --stage on Cloudflare the stage's failed queues",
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
