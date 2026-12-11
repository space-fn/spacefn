// space make:mailable <Name>: a Mailable in modules/<module>/mail.ts, and with
// --queued (or --queue) the Queue its class names, so Mail.queue sends it later.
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
import { pickQueue, queueImport } from "./job.ts";

/** `--queued` and `--queue`, shared with make:notification. */
export const queueOptions = {
	queued: Flag.Boolean("queued").pipe(
		Flag.withDescription("Name a Queue in its class, so it can be sent later with .queue"),
		Flag.withDefault(false),
	),
	queue: Flag.String("queue").pipe(
		Flag.withDescription("The Queue from config/queue.ts. Implies --queued. Default: the only one"),
		Flag.optional,
	),
};

/** The Queue the class names, if any. */
export const queueOf = (
	root: string,
	input: { readonly queued: boolean; readonly queue: Option.Option<string> },
) =>
	input.queued || Option.isSome(input.queue)
		? pickQueue(root, Option.getOrUndefined(input.queue)).pipe(Effect.map(Option.some))
		: Effect.succeed(Option.none<string>());

const mailable = generator({
	name: "mailable",
	description:
		"A Mailable in modules/<module>/mail.ts: send it with Mail.send, or later with --queued and Mail.queue",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. InvoicePaidMail")),
		module: moduleOption,
		...queueOptions,
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Mailable");
			const module = yield* pickModule(root, Option.getOrUndefined(input.module));
			const title = words(Name.replace(/Mail$/, "")).join(" ");
			const subject = title.charAt(0).toUpperCase() + title.slice(1);
			const queue = Option.getOrUndefined(yield* queueOf(root, input));
			return [
				yield* appendToFile(root, `modules/${module}/mail.ts`, {
					name: Name,
					imports: [
						{ from: "spacefn", names: ["Mailable"] },
						...(queue === undefined ? [] : [{ from: queueImport(root), names: [queue] }]),
					],
					code: [
						queue === undefined
							? `/** Send it with Mail.send(new ${Name}({}), { to }). */`
							: `/** Send it with Mail.queue(new ${Name}({}), { to }), by the App that runs ${queue}, or now with Mail.send. */`,
						`export class ${Name} extends Mailable.Class<${Name}>("${Name}")(`,
						"\t{},",
						"\t{",
						...(queue === undefined ? [] : [`\t\tqueue: ${queue},`]),
						`\t\tsubject: () => "${subject}",`,
						`\t\tview: (h) => h.p("${subject}"),`,
						`\t\ttext: () => "${subject}",`,
						"\t},",
						") {}",
						"",
					].join("\n"),
				}),
			];
		}),
});

export default mailable;

/** @deprecated `space make:mail`, the old name of make:mailable. */
export const mailAlias = {
	...mailable,
	name: "mail",
	description: "Deprecated: use make:mailable",
};
