// The `make:*` generators. Each is one file here: list a new one below.
import { Console, Effect } from "effect";
import { Command } from "effect/cli";

import { report } from "../commands/kit.ts";
import event from "./event.ts";
import type { Generator } from "./generator.ts";
import job from "./job.ts";
import mail from "./mail.ts";
import migration from "./migration.ts";
import model from "./model.ts";
import module from "./module.ts";
import page from "./page.ts";

export const generators: readonly Generator[] = [module, model, migration, job, event, mail, page];

/** `space make:<name>`, printing what it wrote. */
export const makeCommand = (generator: Generator) =>
	Command.make(`make:${generator.name}`, generator.config, (input) =>
		generator.run(process.cwd(), input).pipe(
			Effect.flatMap((written) =>
				Console.log(written.map(({ file, action }) => `  ${action} ${file}`).join("\n")),
			),
			Effect.catch(report),
		),
	).pipe(Command.withDescription(generator.description));
