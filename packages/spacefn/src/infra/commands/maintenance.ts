// `space down` and `space up`: maintenance mode, as `space:down` on each App's
// Kv, written the way console commands run (the stage's Kv with --stage, the
// local one without).
import { Console, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { gen } from "spacefn/internal/codegen";

import { runInApp } from "../console.ts";
import { loadInfra, pickApp } from "../load-infra.ts";
import { appFlag, envStageFlag, exitWith, loadEnvOf, report } from "./kit.ts";

const LOAD = 'import { maintenanceCommand as command } from "spacefn/internal/runtime";';

const secretFlag = Flag.String("secret").pipe(
	Flag.withDescription("Visiting any page with ?secret=<this> lets that browser in while down"),
	Flag.optional,
);

const retryFlag = Flag.Int("retry").pipe(
	Flag.withDescription("Seconds for the Retry-After header"),
	Flag.withDefault(60),
);

const setDown = (
	verb: "down" | "up",
	appName: Option.Option<string>,
	stage: Option.Option<string>,
	input: Readonly<Record<string, unknown>>,
) =>
	Effect.gen(function* () {
		const root = process.cwd();
		yield* loadEnvOf(verb, root, stage);
		const stack = yield* loadInfra(root);
		const apps = Option.isSome(appName)
			? [yield* pickApp(stack, appName.value)]
			: stack.apps.filter((app) => !app.observe);
		yield* gen(root, "dev", stack);
		for (const app of apps) {
			const exit = yield* runInApp(root, `${app.dir}/entry.ts`, LOAD, `${app.dir}/entry.ts`, input);
			if (!exit.ok) return yield* exitWith(exit.error);
			yield* Console.log(
				`space ${verb}: ${app.name} is ${verb === "down" ? "down for maintenance" : "up"}`,
			);
		}
	}).pipe(Effect.catch(report));

export const downCommand = Command.make(
	"down",
	{ app: appFlag, stage: envStageFlag, secret: secretFlag, retry: retryFlag },
	({ app, stage, secret, retry }) =>
		setDown("down", app, stage, { down: true, retry, secret: Option.getOrUndefined(secret) }),
).pipe(
	Command.withDescription(
		"Take every App (or --app) down for maintenance: a 503 to all but ?secret=, until space up",
	),
);

export const upCommand = Command.make(
	"up",
	{ app: appFlag, stage: envStageFlag },
	({ app, stage }) => setDown("up", app, stage, { down: false }),
).pipe(Command.withDescription("Bring every App (or --app) back up after space down"));
