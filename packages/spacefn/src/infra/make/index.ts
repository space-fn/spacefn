// The `make:*` generators. Each is one file here: list a new one below.
import { Console, Effect } from "effect";
import { Command } from "effect/cli";

import { report } from "../commands/kit.ts";
import auth from "./auth.ts";
import channel from "./channel.ts";
import command from "./command.ts";
import consoleCommand from "./console.ts";
import endpoint from "./endpoint.ts";
import event from "./event.ts";
import type { Generator } from "./generator.ts";
import job from "./job.ts";
import mail, { mailAlias } from "./mail.ts";
import migration from "./migration.ts";
import model from "./model.ts";
import module from "./module.ts";
import notification from "./notification.ts";
import page from "./page.ts";
import policy from "./policy.ts";
import query from "./query.ts";
import scaffold from "./scaffold.ts";
import theme from "./theme.ts";

export const generators: readonly Generator[] = [
	module,
	model,
	policy,
	query,
	command,
	endpoint,
	channel,
	migration,
	job,
	event,
	mail,
	// oxlint-disable-next-line typescript/no-deprecated
	mailAlias,
	notification,
	page,
	scaffold,
	consoleCommand,
	auth,
	theme,
];

/** `space make:<name>`, printing what it wrote. */
export const makeCommand = (generator: Generator) =>
	Command.make(`make:${generator.name}`, generator.config, (input) =>
		generator.run(process.cwd(), input).pipe(
			Effect.flatMap((made) => {
				const { written, next } = "next" in made ? made : { written: made, next: undefined };
				const lines = written.map(({ file, action }) =>
					action === "kept" ? `  kept ${file} (there already)` : `  ${action} ${file}`,
				);
				return Console.log([...lines, ...(next === undefined ? [] : ["", next])].join("\n"));
			}),
			Effect.catch(report),
		),
	).pipe(Command.withDescription(generator.description));
