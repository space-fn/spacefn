// space make:console <name>: a command of the app's own, in console/.
import { Effect } from "effect";
import { Argument } from "effect/cli";

import { SEGMENT } from "../console.ts";
import { createFile, generator, makeError } from "./generator.ts";

/** `monitors:summary` runs `console/monitors/summary.ts`. */
export const consoleSource = (name: string) =>
	[
		'import { Effect, Schema } from "effect";',
		'import { Console } from "spacefn";',
		"",
		"export default Console.command({",
		'\tdescription: "What it does, for space list and --help",',
		"\t// Each field is a flag: --dry-run.",
		"\targs: Schema.Struct({ dryRun: Schema.Boolean }),",
		`\trun: ({ dryRun }) => Effect.log(\`space ${name}\${dryRun ? " (dry run)" : ""}\`),`,
		"});",
		"",
	].join("\n");

export default generator({
	name: "console",
	description: "A command of the app's own in console/: monitors:summary is space monitors:summary",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. monitors:summary")),
	},
	run: (root, { name }) =>
		Effect.gen(function* () {
			const segments = name.split(":");
			if (!segments.every((segment) => SEGMENT.test(segment)))
				return yield* makeError(
					`${JSON.stringify(name)} can't name a console command`,
					"Use lowercase words and dashes, joined by colons, e.g. monitors:summary.",
				);
			return [yield* createFile(root, `console/${segments.join("/")}.ts`, consoleSource(name))];
		}),
});
