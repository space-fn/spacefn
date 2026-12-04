// space make:event <Name>: an Event in modules/<module>/events.ts.
import { Effect, Option } from "effect";
import { Argument } from "effect/cli";

import { appendToFile, className, generator, moduleOption, pickModule } from "./generator.ts";

export default generator({
	name: "event",
	description: "An Event in modules/<module>/events.ts: listen to it in the entry's listen",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. OrderShipped")),
		module: moduleOption,
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Event");
			const module = yield* pickModule(root, Option.getOrUndefined(input.module));
			return [
				yield* appendToFile(root, `modules/${module}/events.ts`, {
					name: Name,
					imports: [
						{ from: "effect", names: ["Schema"] },
						{ from: "spacefn", names: ["Event"] },
					],
					code: [
						`/** Its listeners are in the entry's \`listen\`: Listen.to(${Name}, [...]). */`,
						`export class ${Name} extends Event.Class<${Name}>("${Name}")({`,
						"\tid: Schema.Number,",
						"}) {}",
						"",
					].join("\n"),
				}),
			];
		}),
});
