// `space key:generate`: a new APP_KEY for Crypt, written to .env.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Console, Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { Crypt } from "spacefn";

import { exitWith } from "./kit.ts";

const line = (text: string, name: string) =>
	new RegExp(`^${name}=(.*)$`, "m")
		.exec(text)?.[1]
		?.trim()
		.replace(/^["']|["']$/g, "");

const set = (text: string, name: string, value: string) => {
	const entry = `${name}=${value}`;
	if (new RegExp(`^${name}=`, "m").test(text))
		return text.replace(new RegExp(`^${name}=.*$`, "m"), entry);
	return `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${entry}\n`;
};

/**
 * `.env`'s text with `key` as its APP_KEY. One there already is kept unless
 * `rotate`, which moves it to the front of APP_PREVIOUS_KEYS, so what it
 * encrypted still decrypts. `undefined` when there is a key and no `rotate`.
 */
export const withKey = (text: string, key: string, rotate: boolean): string | undefined => {
	const current = line(text, "APP_KEY");
	if (!current) return set(text, "APP_KEY", key);
	if (!rotate) return undefined;
	const previous = line(text, "APP_PREVIOUS_KEYS");
	return set(
		set(text, "APP_KEY", key),
		"APP_PREVIOUS_KEYS",
		previous ? `${current},${previous}` : current,
	);
};

export const keyGenerateCommand = Command.make(
	"key:generate",
	{
		show: Flag.Boolean("show").pipe(
			Flag.withDescription("Print a key instead of writing it to .env"),
			Flag.withDefault(false),
		),
		rotate: Flag.Boolean("rotate").pipe(
			Flag.withDescription(
				"Replace .env's APP_KEY, keeping the old one in APP_PREVIOUS_KEYS to decrypt with",
			),
			Flag.withDefault(false),
		),
	},
	({ show, rotate }) =>
		Effect.gen(function* () {
			const key = Crypt.generateKey();
			if (show) return yield* Console.log(key);
			const file = join(process.cwd(), ".env");
			const text = existsSync(file) ? readFileSync(file, "utf8") : "";
			const next = withKey(text, key, rotate);
			if (next === undefined)
				return yield* exitWith(
					"space key:generate: .env has an APP_KEY already. Pass --rotate to replace it, keeping the old one to decrypt with",
				);
			// A new .env is the owner's alone to read; one there already keeps its mode.
			writeFileSync(file, next, { mode: 0o600 });
			yield* Console.log(
				rotate
					? "space key:generate: a new APP_KEY in .env; the old one is in APP_PREVIOUS_KEYS. Set both as secrets where the App deploys, too"
					: "space key:generate: APP_KEY is in .env. Set it as a secret where the App deploys, too",
			);
		}),
).pipe(Command.withDescription("Make an APP_KEY for Crypt, in .env"));
