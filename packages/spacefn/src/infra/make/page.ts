// space make:page <path>: a Page in app/routes/ (or app/<app>/routes/), at the path its file gives.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import { createFile, generator, makeError, words } from "./generator.ts";

const SEGMENT = /^(?:[a-z0-9][a-z0-9_-]*|\[[A-Za-z_]\w*\]|\[\.\.\.[A-Za-z_]\w*\])$/;

/** A Page for `path`: `.params` decodes each `[param]` of it. */
export const pageSource = (path: string) => {
	const params = [...path.matchAll(/\[(?:\.\.\.)?([A-Za-z_]\w*)\]/g)].map((match) => match[1]!);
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
			const path = input.path.replace(/^\/+|\/+$/g, "").replace(/\.tsx?$/, "") || "index";
			if (!path.split("/").every((segment) => SEGMENT.test(segment)))
				return yield* makeError(
					`${JSON.stringify(input.path)} can't be a Page's path`,
					"Use lowercase segments, [param] and [...rest], e.g. orders/[id].",
				);
			const app = Option.getOrUndefined(input.app);
			const routes = app === undefined ? "app/routes" : `app/${app}/routes`;
			if (app === undefined && !existsSync(join(root, routes)) && existsSync(join(root, "app")))
				return yield* makeError(
					"There is no app/routes/: the Stack has several Apps",
					"Pass --app with the App whose folder in app/ the Page goes in.",
				);
			return [yield* createFile(root, `${routes}/${path}.ts`, pageSource(path))];
		}),
});
