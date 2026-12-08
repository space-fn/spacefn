// space make:channel <Name>: a Channel in modules/<module>/api.ts that server code broadcasts to.
import { Effect, Option } from "effect";
import { Argument } from "effect/cli";

import {
	appendToFile,
	className,
	generator,
	kebab,
	moduleOption,
	pickModule,
} from "./generator.ts";

export default generator({
	name: "channel",
	description: "A Channel in modules/<module>/api.ts: a typed stream Pages subscribe to",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. OrderUpdates")),
		module: moduleOption,
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Channel");
			const module = yield* pickModule(root, Option.getOrUndefined(input.module));
			return [
				yield* appendToFile(root, `modules/${module}/api.ts`, {
					name: Name,
					imports: [
						{ from: "effect", names: ["Schema"] },
						{ from: "spacefn/ui", names: ["Channel"] },
					],
					code: [
						`/** Subscribers to { id } get what server code sends with ${Name}.broadcast({ id }, message). */`,
						`export const ${Name} = Channel.make("${kebab(Name)}/:id", {`,
						'\tmessages: Schema.TaggedStruct("Changed", { id: Schema.Number }),',
						'\taccess: "authenticated",',
						"});",
						"",
					].join("\n"),
				}),
			];
		}),
});
