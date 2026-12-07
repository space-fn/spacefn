// space make:theme --from <tweakcn url>: rewrites an App's theme.css from a tweakcn theme,
// each colour a light-dark() pair, so the scheme still follows the system.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { Effect, Option } from "effect";
import { Flag } from "effect/cli";

import { generator, makeError, type Written } from "./generator.ts";

/** The vars of a shadcn registry item, as tweakcn serves them. */
export interface RegistryTheme {
	readonly name?: string;
	readonly cssVars?: {
		readonly theme?: Readonly<Record<string, string>>;
		readonly light?: Readonly<Record<string, string>>;
		readonly dark?: Readonly<Record<string, string>>;
	};
}

/**
 * Where a tweakcn link's registry item is: `/themes/<id>` and the editor's
 * `?theme=<name>` become `/r/themes/<id>`; any other URL is fetched as it is.
 */
export const registryUrl = (from: string): string => {
	const url = new URL(from);
	if (url.hostname.endsWith("tweakcn.com")) {
		const named = url.searchParams.get("theme");
		if (named) return `${url.origin}/r/themes/${encodeURIComponent(named)}.json`;
		const id = /^\/themes\/([^/]+)\/?$/.exec(url.pathname)?.[1];
		if (id) return `${url.origin}/r/themes/${id}`;
	}
	return url.href;
};

const COLOUR = /^(?:oklch|oklab|lch|lab|hsla?|rgba?|color)\(|^#[0-9a-f]{3,8}$/i;

/** shadcn's tokens that aren't the Kit's, such as `--letter-spacing` for `--tracking-normal`. */
const RENAMED: Readonly<Record<string, string>> = { "letter-spacing": "tracking-normal" };

/** `theme.css` for a registry theme: colours as light-dark() pairs, the rest as the light ones. */
export const themeCss = (theme: RegistryTheme, from: string): string => {
	const { theme: shared = {}, light = {}, dark = {} } = theme.cssVars ?? {};
	const names = [...new Set([...Object.keys(shared), ...Object.keys(light), ...Object.keys(dark)])];
	const declarations = names.map((name) => {
		const lightValue = light[name] ?? shared[name] ?? dark[name]!;
		const darkValue = dark[name] ?? shared[name] ?? lightValue;
		const value =
			lightValue !== darkValue && COLOUR.test(lightValue) && COLOUR.test(darkValue)
				? `light-dark(${lightValue}, ${darkValue})`
				: lightValue;
		return `\t--${RENAMED[name] ?? name}: ${value};`;
	});
	return [
		`/*`,
		` * The App's Theme${theme.name ? `, "${theme.name}"` : ""}, from ${from}`,
		` * by space make:theme. It overrides the Kit's tokens: edit it freely. Fonts it`,
		` * names load only if the App adds them, such as with a <link> in head.ts.`,
		` */`,
		`:root {`,
		...declarations,
		`}`,
		``,
	].join("\n");
};

const fetchTheme = (url: string) =>
	Effect.tryPromise({
		try: async () => {
			const response = await fetch(url, { headers: { accept: "application/json" } });
			if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
			return (await response.json()) as RegistryTheme;
		},
		catch: (error) =>
			makeError(
				`Couldn't fetch the theme at ${url}: ${error instanceof Error ? error.message : String(error)}`,
				"Pass a theme's link from tweakcn.com, such as https://tweakcn.com/themes/<id>.",
			),
	});

export default generator({
	name: "theme",
	description: "Rewrites an App's theme.css from a tweakcn theme",
	config: {
		from: Flag.String("from").pipe(
			Flag.withDescription("A tweakcn theme's link, or a shadcn registry item's URL"),
		),
		app: Flag.String("app").pipe(
			Flag.withDescription("Its App, when there are several: app/<app>/theme.css"),
			Flag.optional,
		),
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const url = yield* Effect.try({
				try: () => registryUrl(input.from),
				catch: () =>
					makeError(
						`${JSON.stringify(input.from)} isn't a URL`,
						"Pass a theme's link from tweakcn.com.",
					),
			});
			const theme = yield* fetchTheme(url);
			if (!theme.cssVars?.light && !theme.cssVars?.theme)
				return yield* makeError(
					`${url} isn't a theme`,
					"Its JSON has no cssVars: pass a theme's link from tweakcn.com.",
				);
			const app = Option.getOrUndefined(input.app);
			const file = app === undefined ? "app/theme.css" : `app/${app}/theme.css`;
			if (
				app === undefined &&
				!existsSync(join(root, "app/routes")) &&
				existsSync(join(root, "app"))
			)
				return yield* makeError(
					"There is no app/routes/: the Stack has several Apps",
					"Pass --app with the App whose theme.css to rewrite.",
				);
			const path = join(root, file);
			const action = existsSync(path) ? "updated" : "created";
			yield* Effect.promise(async () => {
				await mkdir(dirname(path), { recursive: true });
				await writeFile(path, themeCss(theme, input.from));
			});
			return [{ file, action } satisfies Written as Written];
		}),
});
