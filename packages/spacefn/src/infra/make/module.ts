// space make:module <name>: a domain in modules/<name>/, with a Query the pages can call.
import { Effect } from "effect";
import { Argument } from "effect/cli";

import { createFile, generator, kebab, makeError, pascal } from "./generator.ts";

export default generator({
	name: "module",
	description: "A module in modules/<name>/: api.ts, api.server.ts and its logic",
	config: { name: Argument.String("name").pipe(Argument.withDescription("e.g. orders")) },
	run: (root, { name }) =>
		Effect.gen(function* () {
			const folder = kebab(name);
			if (folder === "")
				return yield* makeError(`${JSON.stringify(name)} can't name a module`, "e.g. orders");
			const Name = pascal(name);
			const dir = `modules/${folder}`;
			return [
				yield* createFile(
					root,
					`${dir}/api.ts`,
					[
						`// The ${folder} Queries and Commands, as the pages see them. The browser imports this file too,`,
						"// so it only declares them: api.server.ts beside it implements them on the server.",
						'import { Schema } from "effect";',
						'import { Query } from "spacefn/ui";',
						"",
						`export const List${Name} = Query.make("List${Name}", {`,
						"\tsuccess: Schema.Array(Schema.String),",
						'\taccess: "anyone",',
						'\tstaleTime: "1 minute",',
						"});",
						"",
					].join("\n"),
				),
				yield* createFile(
					root,
					`${dir}/api.server.ts`,
					[
						"// What the pages' Queries and Commands run on the server. The browser calls them over RPC.",
						'import { Api } from "spacefn";',
						"",
						`import * as ${Name} from "./${folder}.ts";`,
						"",
						"export default Api.handle({",
						`\tList${Name}: () => ${Name}.list,`,
						"});",
						"",
					].join("\n"),
				),
				yield* createFile(
					root,
					`${dir}/${folder}.ts`,
					[
						'import { Effect } from "effect";',
						"",
						`/** What List${Name} answers. */`,
						"export const list = Effect.succeed<readonly string[]>([]);",
						"",
					].join("\n"),
				),
			];
		}),
});
