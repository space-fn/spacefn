// space make:page <path>: a Page in app/routes/ (or app/<app>/routes/), at the path its file gives.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import { createFile, generator, makeError, words } from "./generator.ts";

const SEGMENT = /^(?:[a-z0-9][a-z0-9_-]*|\[[A-Za-z_]\w*\]|\[\.\.\.[A-Za-z_]\w*\])$/;

/** A Page's or Endpoint's file in app/routes/ (or app/<app>/routes/), and its path there. */
export const routeFile = (
	root: string,
	raw: string,
	app: string | undefined,
	what: "Page" | "Endpoint",
) =>
	Effect.gen(function* () {
		const path = raw.replace(/^\/+|\/+$/g, "").replace(/\.tsx?$/, "") || "index";
		if (!path.split("/").every((segment) => SEGMENT.test(segment)))
			return yield* makeError(
				`${JSON.stringify(raw)} can't be a ${what}'s path`,
				"Use lowercase segments, [param] and [...rest], e.g. orders/[id].",
			);
		const routes = app === undefined ? "app/routes" : `app/${app}/routes`;
		if (app === undefined && !existsSync(join(root, routes)) && existsSync(join(root, "app")))
			return yield* makeError(
				"There is no app/routes/: the Stack has several Apps",
				`Pass --app with the App whose folder in app/ the ${what} goes in.`,
			);
		return { path, file: `${routes}/${path}.ts` };
	});

/** The `[param]` and `[...rest]` names of a route's path. */
export const routeParams = (path: string) =>
	[...path.matchAll(/\[(?:\.\.\.)?([A-Za-z_]\w*)\]/g)].map((match) => match[1]!);

/** A Page for `path`: `.params` decodes each `[param]` of it. */
export const pageSource = (path: string) => {
	const params = routeParams(path);
	const last = path
		.split("/")
		.filter((segment) => !segment.startsWith("["))
		.at(-1);
	const title =
		last === undefined || last === "index"
			? "Home"
			: words(last)
					.join(" ")
					.replace(/^./, (c) => c.toUpperCase());
	const start =
		params.length === 0
			? "Page.make"
			: `Page.params({ ${params.map((param) => `${param}: Schema.String`).join(", ")} }).make`;
	return [
		"// A Page: the server renders it and the browser hydrates it.",
		params.length === 0 ? undefined : 'import { Schema } from "effect";',
		'import { Head } from "effect/ui";',
		'import { Page } from "spacefn/ui";',
		"",
		`export default ${start}({`,
		"\tinit: () => ({}),",
		"\tupdate: ($) => $.model,",
		`\thead: () => [Head.title("${title}")],`,
		`\tview: (h) => h.main.children(h.h1.children("${title}")),`,
		"});",
		"",
	]
		.filter((line) => line !== undefined)
		.join("\n");
};

export default generator({
	name: "page",
	description: "A Page in app/routes/: dashboard/[id] is /dashboard/:id",
	config: {
		path: Argument.String("path").pipe(Argument.withDescription("e.g. orders/[id]")),
		app: Flag.String("app").pipe(
			Flag.withDescription("Its App, when there are several: app/<app>/routes/"),
			Flag.optional,
		),
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const route = yield* routeFile(root, input.path, Option.getOrUndefined(input.app), "Page");
			return [yield* createFile(root, route.file, pageSource(route.path))];
		}),
});
