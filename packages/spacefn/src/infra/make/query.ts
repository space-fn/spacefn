// space make:query <Name>: a Query in modules/<module>/api.ts, and its handler in api.server.ts.
// make:command is the same for a Command.
import { Effect, Option } from "effect";
import { Argument } from "effect/cli";

import {
	addHandler,
	appendToFile,
	className,
	generator,
	moduleOption,
	pickModule,
} from "./generator.ts";

const kinds = {
	Query: {
		description: "A Query in modules/<module>/api.ts, a read a Page asks for, and its handler",
		example: "e.g. FindOrder",
		options: [
			"\tsuccess: Schema.String,",
			'\taccess: "authenticated",',
			'\tstaleTime: "1 minute",',
		],
		handler: (Name: string) => `({ id }) => Effect.succeed(\`${Name} \${id}\`)`,
	},
	Command: {
		description: "A Command in modules/<module>/api.ts, a change a Page asks for, and its handler",
		example: "e.g. ShipOrder",
		options: ['\taccess: "authenticated",'],
		handler: (Name: string) => `({ id }) => Effect.log(\`${Name} \${id}\`)`,
	},
} as const;

/** `make:query` or `make:command`. */
export const apiGenerator = (kind: keyof typeof kinds) =>
	generator({
		name: kind.toLowerCase(),
		description: kinds[kind].description,
		config: {
			name: Argument.String("name").pipe(Argument.withDescription(kinds[kind].example)),
			module: moduleOption,
		},
		run: (root, input) =>
			Effect.gen(function* () {
				const Name = yield* className(input.name, kind);
				const module = yield* pickModule(root, Option.getOrUndefined(input.module));
				return [
					yield* appendToFile(root, `modules/${module}/api.ts`, {
						name: Name,
						imports: [
							{ from: "effect", names: ["Schema"] },
							{ from: "spacefn/ui", names: [kind] },
						],
						code: [
							`/** Its handler is in api.server.ts. */`,
							`export const ${Name} = ${kind}.make("${Name}", {`,
							"\tpayload: { id: Schema.Number },",
							...kinds[kind].options,
							"});",
							"",
						].join("\n"),
					}),
					yield* addHandler(root, module, {
						name: Name,
						imports: [{ from: "effect", names: ["Effect"] }],
						code: kinds[kind].handler(Name),
					}),
				];
			}),
	});

export default apiGenerator("Query");
