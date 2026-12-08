// space make:policy <Model>: the Model's Policy in modules/<module>/policies.ts.
import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import { appendToFile, className, generator, moduleName } from "./generator.ts";

/** The Policy of the Model `Name`: each rule answers `answer` until the App writes it. */
export const policyCode = (
	Name: string,
	rules: readonly string[],
	answer: string,
	comment?: string,
) =>
	[
		`/**`,
		` * Who may do what to a ${Name}: one rule per Action, each \`({ user, model }) =>\``,
		` * a boolean or an Effect of one. Ask it with \`${Name}Policy.can(...)\` in \`access\`,`,
		` * or \`${Name}Policy.authorize(...)\` in a handler.`,
		` */`,
		`export const ${Name}Policy = Policy.make(${Name}, {`,
		...rules.map(
			(rule) => `\t${rule}: () => ${answer},${comment === undefined ? "" : ` // ${comment}`}`,
		),
		"});",
		"",
	].join("\n");

export default generator({
	name: "policy",
	description:
		"A Model's Policy in modules/<module>/policies.ts, by default the module of its plural",
	config: {
		name: Argument.String("model").pipe(Argument.withDescription("Its Model, e.g. Post")),
		module: Flag.String("module").pipe(
			Flag.withDescription("Its module, where models.ts has the Model. Default: its plural"),
			Flag.optional,
		),
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Policy");
			const module = Option.getOrElse(input.module, () => moduleName(Name));
			return [
				yield* appendToFile(root, `modules/${module}/policies.ts`, {
					name: `${Name}Policy`,
					imports: [
						{ from: "spacefn", names: ["Policy"] },
						{ from: "./models.ts", names: [Name] },
					],
					code: policyCode(Name, ["view", "create", "update", "delete"], "false"),
				}),
			];
		}),
});
