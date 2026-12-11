// space make:job <Name>: a Job in modules/<module>/jobs.ts, on a Queue from config/queue.ts (infra/ on Cloudflare).
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import {
	appendToFile,
	className,
	generator,
	makeError,
	moduleOption,
	pickModule,
	resourceDir,
} from "./generator.ts";

/** Where the app's Queues are declared, as code imports it: `#config/queue.ts`, or `#infra/queue.ts` on Cloudflare. */
export const queueImport = (root: string) => `#${resourceDir(root)}/queue.ts`;

/** The Queue a Job runs on: `--queue`, or the only one the app's `queue.ts` exports. */
export const pickQueue = (root: string, name: string | undefined) =>
	Effect.gen(function* () {
		const dir = resourceDir(root);
		const file = join(root, dir, "queue.ts");
		const declare =
			dir === "infra"
				? 'Declare one: export const Emails = Queue.make("emails"), and list it in the App\'s uses.'
				: 'Declare one: export const Emails = Queue.make("emails").';
		const source = existsSync(file) ? yield* Effect.promise(() => readFile(file, "utf8")) : "";
		const queues = [...source.matchAll(/export const (\w+)\s*=\s*Queue\.make\(/g)].map(
			(match) => match[1]!,
		);
		if (name !== undefined) {
			if (queues.includes(name)) return name;
			return yield* makeError(
				`${dir}/queue.ts exports no Queue named ${name}`,
				queues.length === 0 ? declare : `Its Queues are ${queues.join(", ")}.`,
			);
		}
		if (queues.length === 1) return queues[0]!;
		return yield* makeError(
			queues.length === 0 ? `A Job needs a Queue, and ${dir}/queue.ts has none` : "Which Queue?",
			queues.length === 0 ? declare : `Pass --queue with one of ${queues.join(", ")}.`,
		);
	});

export default generator({
	name: "job",
	description: "A Job in modules/<module>/jobs.ts: a payload, and what to do with it later",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. SendInvoice")),
		module: moduleOption,
		queue: Flag.String("queue").pipe(
			Flag.withDescription("The Queue from config/queue.ts it runs on. Default: the only one"),
			Flag.optional,
		),
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Job");
			const module = yield* pickModule(root, Option.getOrUndefined(input.module));
			const queue = yield* pickQueue(root, Option.getOrUndefined(input.queue));
			return [
				yield* appendToFile(root, `modules/${module}/jobs.ts`, {
					name: Name,
					imports: [
						{ from: "effect", names: ["Effect", "Schema"] },
						{ from: "spacefn", names: ["Job"] },
						{ from: queueImport(root), names: [queue] },
					],
					code: [
						`/** Runs on the ${queue} queue: list it in the \`jobs\` of the entry.ts of the App that runs it. */`,
						`export class ${Name} extends Job.Class<${Name}>("${Name}")(`,
						"\t{ id: Schema.Number },",
						`\t{ queue: ${queue}, tries: 3, backoff: "1 minute" },`,
						`\t({ id }) => Effect.log(\`${Name} \${id}\`),`,
						") {}",
						"",
					].join("\n"),
				}),
			];
		}),
});
