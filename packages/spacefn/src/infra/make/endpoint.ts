// space make:endpoint <path>: an Endpoint in app/routes/ (or app/<app>/routes/), at the path its file gives.
import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import { createFile, generator } from "./generator.ts";
import { routeFile, routeParams } from "./page.ts";

const methods = ["get", "post", "put", "patch", "delete"] as const;

/** An Endpoint for `path`: `params` decodes each `[param]` of it. */
export const endpointSource = (path: string, method: (typeof methods)[number]) => {
	const params = routeParams(path);
	const url = `/${path.replace(/(^|\/)index$/, "").replace(/\[(?:\.\.\.)?(\w+)\]/g, ":$1")}`;
	return [
		`// ${method.toUpperCase()} ${url}: for callers other than Pages, such as webhooks or a public API.`,
		params.length === 0
			? 'import { Effect } from "effect";'
			: 'import { Effect, Schema } from "effect";',
		'import { Endpoint } from "spacefn";',
		"",
		...(params.length === 0
			? [
					`export default Endpoint.${method}({ access: "authenticated" }).handle(() =>`,
					"\tEffect.succeed({ ok: true }),",
				]
			: [
					`const params = { ${params.map((param) => `${param}: Schema.String`).join(", ")} };`,
					"",
					`export default Endpoint.${method}({ params, access: "authenticated" }).handle(({ params }) =>`,
					"\tEffect.succeed(params),",
				]),
		");",
		"",
	].join("\n");
};

export default generator({
	name: "endpoint",
	description: "An Endpoint in app/routes/: webhooks/[id] is /webhooks/:id",
	config: {
		path: Argument.String("path").pipe(Argument.withDescription("e.g. webhooks/[id]")),
		method: Flag.Literals("method", methods).pipe(
			Flag.withDescription("Its HTTP method"),
			Flag.withDefault("get"),
		),
		app: Flag.String("app").pipe(
			Flag.withDescription("Its App, when there are several: app/<app>/routes/"),
			Flag.optional,
		),
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const route = yield* routeFile(
				root,
				input.path,
				Option.getOrUndefined(input.app),
				"Endpoint",
			);
			return [yield* createFile(root, route.file, endpointSource(route.path, input.method))];
		}),
});
