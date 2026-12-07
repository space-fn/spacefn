// `space feature:activate` and `feature:deactivate`: a Feature's stored value,
// on the Kv of the App's entry as `space` runs it, the way console commands run.
import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { gen } from "spacefn/internal/codegen";

import { runInApp } from "../console.ts";
import { loadInfra, pickApp } from "../load-infra.ts";
import { appFlag, envStageFlag, exitWith, loadEnvOf, report } from "./kit.ts";

const nameArgument = Argument.String("name").pipe(
	Argument.withDescription("The Feature's name, as Feature.make gives it"),
);

const forFlag = Flag.String("for").pipe(
	Flag.withDescription("Only for this scope's key, e.g. a user's id. Default: everyone"),
	Flag.optional,
);

const LOAD = 'import { featureCommand as command } from "spacefn/internal/runtime";';

const featureVerb = (active: boolean) =>
	Command.make(
		active ? "feature:activate" : "feature:deactivate",
		{ name: nameArgument, scope: forFlag, app: appFlag, stage: envStageFlag },
		({ name, scope, app: appName, stage }) =>
			Effect.gen(function* () {
				const root = process.cwd();
				yield* loadEnvOf("feature", root, stage);
				const stack = yield* loadInfra(root);
				const app = yield* pickApp(stack, Option.getOrUndefined(appName));
				yield* gen(root, "dev", stack);
				const exit = yield* runInApp(root, `${app.dir}/entry.ts`, LOAD, `${app.dir}/entry.ts`, {
					name,
					for: scope,
					active,
				});
				if (!exit.ok) return yield* exitWith(exit.error);
				const who = Option.match(scope, { onNone: () => "everyone", onSome: (key) => key });
				yield* Console.log(
					`space ${active ? "feature:activate" : "feature:deactivate"}: ${name} is ${active ? "on" : "off"} for ${who} (${app.name})`,
				);
			}).pipe(Effect.catch(report)),
	).pipe(
		Command.withDescription(
			`Turn a Feature ${active ? "on" : "off"} for everyone, or --for one scope, on the App's Kv`,
		),
	);

export const featureActivateCommand = featureVerb(true);
export const featureDeactivateCommand = featureVerb(false);
