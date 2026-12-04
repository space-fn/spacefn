// space make:mail <Name>: a Mailable in modules/<module>/mail.ts.
import { Effect, Option } from "effect";
import { Argument } from "effect/cli";

import {
	appendToFile,
	className,
	generator,
	moduleOption,
	pickModule,
	words,
} from "./generator.ts";

export default generator({
	name: "mail",
	description: "A Mailable in modules/<module>/mail.ts: send it with Mail.send",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. InvoicePaidMail")),
		module: moduleOption,
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Mailable");
			const module = yield* pickModule(root, Option.getOrUndefined(input.module));
			const title = words(Name.replace(/Mail$/, "")).join(" ");
			const subject = title.charAt(0).toUpperCase() + title.slice(1);
			return [
				yield* appendToFile(root, `modules/${module}/mail.ts`, {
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
				}),
			];
		}),
});
