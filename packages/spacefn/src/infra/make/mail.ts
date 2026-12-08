// space make:mail <Name>: a Mailable in modules/<module>/mail.ts, and with
// --queued the Mail.job that sends it later.
import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import {
	appendToFile,
	className,
	generator,
	moduleOption,
	pickModule,
	words,
} from "./generator.ts";
import { pickQueue } from "./job.ts";

export default generator({
	name: "mail",
	description:
		"A Mailable in modules/<module>/mail.ts: send it with Mail.send, or later with --queued",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. InvoicePaidMail")),
		module: moduleOption,
		queued: Flag.Boolean("queued").pipe(
			Flag.withDescription("Also make the Mail.job that sends it later, from a Queue"),
			Flag.withDefault(false),
		),
		queue: Flag.String("queue").pipe(
			Flag.withDescription("With --queued, the Queue from infra/queue.ts. Default: the only one"),
			Flag.optional,
		),
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Mailable");
			const module = yield* pickModule(root, Option.getOrUndefined(input.module));
			const title = words(Name.replace(/Mail$/, "")).join(" ");
			const subject = title.charAt(0).toUpperCase() + title.slice(1);
			const queue = input.queued
				? yield* pickQueue(root, Option.getOrUndefined(input.queue))
				: undefined;
			const mailable = yield* appendToFile(root, `modules/${module}/mail.ts`, {
				name: Name,
				imports: [
					{ from: "effect", names: ["Schema"] },
					{ from: "spacefn", names: ["Mailable"] },
				],
				code: [
					`/** Send it with Mail.send(new ${Name}({ to })). */`,
					`export class ${Name} extends Mailable.Class<${Name}>("${Name}")(`,
					"\t{ to: Schema.String },",
					"\t{",
					`\t\tsubject: () => "${subject}",`,
					`\t\tview: (h) => h.p("${subject}"),`,
					`\t\ttext: () => "${subject}",`,
					"\t},",
					") {}",
					"",
				].join("\n"),
			});
			if (queue === undefined) return [mailable];
			return [
				mailable,
				yield* appendToFile(root, `modules/${module}/mail.ts`, {
					name: `Send${Name}`,
					imports: [
						{ from: "spacefn", names: ["Mail"] },
						{ from: "#infra/queue.ts", names: [queue] },
					],
					code: [
						`/** Sends ${Name} later: Send${Name}.send(new ${Name}({ to })). List it in the \`jobs\` of the entry.ts of the App that runs ${queue}. */`,
						`export const Send${Name} = Mail.job({ queue: ${queue}, mailables: [${Name}] });`,
						"",
					].join("\n"),
				}),
			];
		}),
});
