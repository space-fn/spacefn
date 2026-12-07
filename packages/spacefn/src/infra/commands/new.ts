// `space new [dir]`: create-spacefn, through the package manager that runs space.
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { run } from "../process.ts";
import { exitCode, report } from "./kit.ts";

/** `pnpm`, `bun`, `yarn` or `npm`, from the user agent a package manager sets for scripts. */
export const packageManager = (userAgent: string | undefined) => {
	const name = userAgent?.split("/")[0];
	return name === "pnpm" || name === "bun" || name === "yarn" ? name : "npm";
};

/** `pnpm create spacefn my-app --platform node`, as each package manager spells it. */
export const createArgs = (dir: string, platform: string | undefined) => [
	"create",
	"spacefn",
	dir,
	...(platform === undefined ? [] : ["--platform", platform]),
];

export const newCommand = Command.make(
	"new",
	{
		dir: Argument.String("dir").pipe(
			Argument.withDescription("The app's folder. Default: spacefn-app"),
			Argument.withDefault("spacefn-app"),
		),
		platform: Flag.Literals("platform", ["cloudflare", "node"]).pipe(
			Flag.withDescription("Cloudflare Workers or Node (Bun in Docker). Default: it asks"),
			Flag.optional,
		),
	},
	({ dir, platform }) =>
		Effect.gen(function* () {
			const pm = packageManager(process.env.npm_config_user_agent);
			yield* exitCode(
				yield* run(pm, createArgs(dir, Option.getOrUndefined(platform)), { cwd: process.cwd() }),
			);
		}).pipe(Effect.catch(report)),
).pipe(
	Command.withDescription("Create an app: create-spacefn, with the package manager that ran space"),
);
