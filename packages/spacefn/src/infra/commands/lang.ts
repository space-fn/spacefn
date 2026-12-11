// `space locale:add` copies the default Locale's Lang files into a new Locale;
// `space locale:set` sets an Override on the App's Kv, the way console commands run.
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { gen } from "spacefn/internal/codegen";
import { SpaceError } from "spacefn/internal/runtime";

import { runInApp } from "../console.ts";
import { loadInfra, pickApp } from "../load-infra.ts";
import { appFlag, exitWith, loadDotEnv, report } from "./kit.ts";

const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const localeArgument = Argument.String("locale").pipe(
	Argument.withDescription("A Locale, e.g. fr or pt-BR"),
);

/** Flat `a.b` keys as the nested JSON a Lang file holds. */
const nest = (flat: Readonly<Record<string, string>>): Record<string, unknown> => {
	const root: Record<string, unknown> = {};
	for (const [key, text] of Object.entries(flat)) {
		const path = key.split(".");
		let at = root;
		for (const part of path.slice(0, -1)) at = (at[part] ??= {}) as Record<string, unknown>;
		at[path.at(-1)!] = text;
	}
	return root;
};

/**
 * Copies each Lang file of `from` into `to` under `langDir`, keeping any `to`
 * has already, and writes the Kit's English words as `to`'s `kit.json` when
 * `from` has none. The names of the files it wrote.
 */
export const addLocale = (
	langDir: string,
	from: string,
	to: string,
	kit: Readonly<Record<string, string>> = {},
): string[] => {
	const source = join(langDir, from);
	if (!existsSync(source)) return [];
	const target = join(langDir, to);
	mkdirSync(target, { recursive: true });
	const copied: string[] = [];
	for (const file of readdirSync(source)
		.filter((name) => name.endsWith(".json"))
		.sort()) {
		if (existsSync(join(target, file))) continue;
		copyFileSync(join(source, file), join(target, file));
		copied.push(file);
	}
	if (Object.keys(kit).length > 0 && !existsSync(join(target, "kit.json"))) {
		writeFileSync(join(target, "kit.json"), `${JSON.stringify(nest(kit), null, "\t")}\n`);
		copied.push("kit.json");
	}
	return copied;
};

export const langAddCommand = Command.make(
	"locale:add",
	{ locale: localeArgument, app: appFlag },
	({ locale, app: appName }) =>
		Effect.gen(function* () {
			const root = process.cwd();
			const stack = yield* loadInfra(root);
			const app = yield* pickApp(stack, Option.getOrUndefined(appName));
			if (!LOCALE.test(locale))
				return yield* exitWith(`space locale:add: ${locale} is not a Locale, e.g. fr or pt-BR`);
			const from = app.lang?.default ?? "en";
			const langDir = join(root, app.dir, "lang");
			if (!existsSync(join(langDir, from)))
				return yield* new SpaceError({
					code: "LANG_ADD",
					message: `${app.dir}/lang/${from}/ has no Lang files to copy`,
					hint: `Add ${app.dir}/lang/${from}/common.json first.`,
				});
			const copied = addLocale(langDir, from, locale);
			yield* Console.log(
				copied.length === 0
					? `space locale:add: ${app.dir}/lang/${locale}/ already has every Namespace of ${from}`
					: `space locale:add: copied ${copied.join(", ")} from ${from} to ${app.dir}/lang/${locale}/; translate them there`,
			);
		}).pipe(Effect.catch(report)),
).pipe(Command.withDescription("Add a Locale: copy the default Locale's Lang files to translate"));

const LOAD = 'import { langSetCommand as command } from "spacefn/internal/runtime";';

export const langSetCommand = Command.make(
	"locale:set",
	{
		locale: localeArgument,
		key: Argument.String("key").pipe(
			Argument.withDescription("The key, as t takes it: cart.title"),
		),
		text: Argument.String("text").pipe(
			Argument.withDescription("The new text. Leave it out with --unset"),
			Argument.optional,
		),
		unset: Flag.Boolean("unset").pipe(
			Flag.withDescription("Drop the Override, so the Lang file's text shows again"),
			Flag.withDefault(false),
		),
		app: appFlag,
	},
	({ locale, key, text, unset, app: appName }) =>
		Effect.gen(function* () {
			if (unset === Option.isSome(text))
				return yield* exitWith("space locale:set: give the new text, or --unset, not both");
			const root = process.cwd();
			loadDotEnv(root);
			const stack = yield* loadInfra(root);
			const app = yield* pickApp(stack, Option.getOrUndefined(appName));
			yield* gen(root, "dev", stack);
			const exit = yield* runInApp(root, `${app.dir}/entry.ts`, LOAD, `${app.dir}/entry.ts`, {
				locale,
				key,
				text: Option.getOrUndefined(text),
			});
			if (!exit.ok) return yield* exitWith(exit.error);
			yield* Console.log(
				unset
					? `space locale:set: dropped the ${locale} Override of ${key} (${app.name})`
					: `space locale:set: ${key} in ${locale} is now ${JSON.stringify(Option.getOrThrow(text))} (${app.name})`,
			);
		}).pipe(Effect.catch(report)),
).pipe(Command.withDescription("Override a Translation on the App's Kv, without a deploy"));
