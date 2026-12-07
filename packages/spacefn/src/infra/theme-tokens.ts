/**
 * Writing tokens into an App's `theme.css`, for the showcase's theme editor:
 * each one replaces its declaration in the file's first `:root` block, or is
 * added at that block's end. Comments, other rules and the file's layout stay.
 */
import { THEME_TOKENS } from "spacefn/internal/kit";

/** A value that can't end its declaration, open a block, or load anything. */
const UNSAFE = /[;{}<>\\\n\r]|\/\*|\*\/|url\(|@/i;

/** The tokens in `body`, if every name is the Theme's and every value is safe. */
export const themeTokens = (body: unknown): Readonly<Record<string, string>> | undefined => {
	if (typeof body !== "object" || body === null) return undefined;
	const tokens = (body as { tokens?: unknown }).tokens;
	if (typeof tokens !== "object" || tokens === null || Array.isArray(tokens)) return undefined;
	const entries = Object.entries(tokens);
	const valid = entries.every(
		([name, value]) =>
			THEME_TOKENS.has(name) &&
			typeof value === "string" &&
			value.trim() !== "" &&
			value.length <= 300 &&
			!UNSAFE.test(value),
	);
	return valid && entries.length > 0
		? (Object.fromEntries(entries) as Record<string, string>)
		: undefined;
};

/** `css` with its comments and strings blanked out, so indices still line up. */
const mask = (css: string) =>
	css.replace(/\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (match) =>
		match.replace(/[^\n]/g, " "),
	);

/** `css` with `tokens` set in its first `:root` block, made if it has none. */
export const setTokens = (css: string, tokens: Readonly<Record<string, string>>): string => {
	const masked = mask(css);
	const open = /:root\s*\{/.exec(masked);
	if (!open) {
		const block = Object.entries(tokens).map(([name, value]) => `\t--${name}: ${value};`);
		const lead = css === "" || css.endsWith("\n\n") ? "" : css.endsWith("\n") ? "\n" : "\n\n";
		return `${css}${lead}:root {\n${block.join("\n")}\n}\n`;
	}
	const start = open.index + open[0].length;
	let depth = 1;
	let end = start;
	for (; end < masked.length && depth > 0; end++)
		if (masked[end] === "{") depth++;
		else if (masked[end] === "}") depth--;
	end--;
	let out = css;
	let body = masked.slice(start, end);
	const added: Array<string> = [];
	// Replace from the last match back, so earlier indices stay right.
	const edits: Array<{ from: number; to: number; text: string }> = [];
	for (const [name, value] of Object.entries(tokens)) {
		const found = new RegExp(`(^|[\\s;{])--${name}\\s*:([^;}]*)`).exec(body);
		if (!found) {
			added.push(`\t--${name}: ${value};`);
			continue;
		}
		const from = start + found.index + found[1]!.length;
		edits.push({
			from,
			to: from + found[0].length - found[1]!.length,
			text: `--${name}: ${value}`,
		});
	}
	for (const { from, to, text } of edits.sort((a, b) => b.from - a.from))
		out = out.slice(0, from) + text + out.slice(to);
	if (added.length === 0) return out;
	// The block's end moved by the edits: find it again in the edited text.
	const shift = edits.reduce((sum, e) => sum + e.text.length - (e.to - e.from), 0);
	const close = end + shift;
	body = out.slice(0, close);
	const trimmed = body.replace(/\s*$/, "");
	const needsSemicolon = !/[;{]$/.test(mask(trimmed).trimEnd());
	return `${trimmed}${needsSemicolon ? ";" : ""}\n${added.join("\n")}\n${out.slice(close)}`;
};
