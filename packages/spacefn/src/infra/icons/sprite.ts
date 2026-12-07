/**
 * The icon sprite: Lucide's icons, from lucide-static, as `<symbol>`s. The
 * Vite plugin serves and builds one with only the icons an App's source names,
 * so the sprite stays small (ADR 0014). Node only.
 */
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

type IconNode = ReadonlyArray<readonly [string, Readonly<Record<string, string>>]>;

const require = createRequire(import.meta.url);

let nodes: Promise<Readonly<Record<string, IconNode>>> | undefined;

/** Every Lucide icon's elements, by name. */
export const lucideIcons = (): Promise<Readonly<Record<string, IconNode>>> =>
	(nodes ??= readFile(require.resolve("lucide-static/icon-nodes.json"), "utf8").then(
		(text) => JSON.parse(text) as Record<string, IconNode>,
	));

/** The icons the Kit's own components draw, always in the sprite. */
export const KIT_ICONS: ReadonlyArray<string> = [
	"arrow-down",
	"arrow-down-right",
	"arrow-up",
	"arrow-up-right",
	"bell",
	"calendar",
	"check",
	"chevron-down",
	"chevron-left",
	"chevron-right",
	"chevrons-up-down",
	"circle-check",
	"circle-exclamation-point",
	"circle-plus",
	"clock",
	"copy",
	"ellipsis",
	"eye",
	"eye-off",
	"file",
	"file-question-mark",
	"folder",
	"grip-vertical",
	"info",
	"loader-circle",
	"lock",
	"minus",
	"moon",
	"panel-left",
	"plus",
	"search",
	"send",
	"server-crash",
	"settings-2",
	"sun",
	"sun-moon",
	"triangle-exclamation-point",
	"upload",
	"x",
];

const escape = (value: string) =>
	value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** A sprite of the named icons; names Lucide doesn't have are left out. */
export const iconSprite = async (names: Iterable<string>): Promise<string> => {
	const icons = await lucideIcons();
	const symbols = [...new Set(names)]
		.filter((name) => Object.hasOwn(icons, name))
		.sort()
		.map((name) => {
			const parts = icons[name]!.map(
				([tag, attrs]) =>
					`<${tag}${Object.entries(attrs)
						.map(([key, value]) => ` ${key}="${escape(value)}"`)
						.join("")}/>`,
			);
			return `<symbol id="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${parts.join("")}</symbol>`;
		});
	return `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join("")}</svg>`;
};

/** The quoted words in some source that could be icon names, such as `"plus"`. */
export const iconNamesIn = (source: string): Set<string> =>
	new Set(Array.from(source.matchAll(/["'`]([a-z][a-z0-9-]*)["'`]/g), (match) => match[1]!));

const SOURCE = /\.(ts|tsx|js|jsx|mts|html|md)$/;

/** Folders that hold no source of the App's own: dependencies, build output, dot folders. */
const SKIP = (name: string) => name === "node_modules" || name === "dist" || name.startsWith(".");

/**
 * The icon names the source files under `dir` mention, plus the Kit's own. Give
 * it the project's root: a frame in `lib/` or a menu in `modules/` names icons too.
 */
export const iconNamesUsed = async (dir: string): Promise<Set<string>> => {
	const names = new Set(KIT_ICONS);
	const walk = async (folder: string): Promise<void> => {
		const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (!SKIP(entry.name)) await walk(join(folder, entry.name));
			} else if (SOURCE.test(entry.name)) {
				const text = await readFile(join(folder, entry.name), "utf8").catch(() => "");
				for (const name of iconNamesIn(text)) names.add(name);
			}
		}
	};
	await walk(dir);
	return names;
};

/** `names.ts`: the union of Lucide's icon names, for `Ui.icon` and `icon`. */
export const iconNamesModule = async (): Promise<string> => {
	const names = Object.keys(await lucideIcons()).sort();
	return [
		"// Generated from lucide-static by `pnpm icons`; don't edit.",
		"",
		"/** A Lucide icon's name: https://lucide.dev/icons */",
		"export type IconName =",
		...names.map((name, i) => `\t| ${JSON.stringify(name)}${i === names.length - 1 ? ";" : ""}`),
		"",
	].join("\n");
};
