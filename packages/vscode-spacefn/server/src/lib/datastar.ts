/** Reads the Datastar in an `html` template body: attributes, declared signals and `$signal` uses. */

/** A `[start, end)` stretch of the template body. */
export interface Span {
	start: number;
	end: number;
}

export interface HtmlAttribute extends Span {
	name: string;
	/** The value between its quotes (or the bare value), when it has one. */
	value?: Span;
}

/** Replaces each `${...}` with spaces, so offsets stay put while the HTML parses cleanly. */
export function maskHoles(htmlText: string): { masked: string; holes: Span[] } {
	let masked = "";
	const holes: Span[] = [];
	let i = 0;
	while (i < htmlText.length) {
		if (htmlText[i] === "$" && htmlText[i + 1] === "{") {
			let depth = 1;
			let j = i + 2;
			while (j < htmlText.length && depth > 0) {
				if (htmlText[j] === "{") depth++;
				else if (htmlText[j] === "}") depth--;
				j++;
			}
			masked += " ".repeat(j - i);
			holes.push({ start: i, end: j });
			i = j;
		} else {
			masked += htmlText[i];
			i++;
		}
	}
	return { masked, holes };
}

/** A tag in the body: where it opens and closes, and its attributes. */
export interface HtmlTag extends Span {
	attributes: HtmlAttribute[];
}

/** Every opening tag with its attributes. Pass a body with holes masked. */
export function htmlTags(htmlText: string): HtmlTag[] {
	const tags: HtmlTag[] = [];
	let index = 0;

	while (index < htmlText.length) {
		if (htmlText[index] !== "<") {
			index++;
			continue;
		}
		if (htmlText.startsWith("<!--", index)) {
			const commentEnd = htmlText.indexOf("-->", index + 4);
			index = commentEnd === -1 ? htmlText.length : commentEnd + 3;
			continue;
		}

		const tagStart = index;
		let cursor = index + 1;
		if (!/[a-z]/i.test(htmlText[cursor] ?? "")) {
			index++;
			continue;
		}

		while (cursor < htmlText.length && !/[\s/>]/.test(htmlText[cursor]!)) cursor++;

		const attributes: HtmlAttribute[] = [];
		let closed = false;
		while (cursor < htmlText.length) {
			while (/\s/.test(htmlText[cursor] ?? "")) cursor++;
			if (htmlText[cursor] === ">") {
				cursor++;
				closed = true;
				break;
			}
			if (htmlText[cursor] === "/" && htmlText[cursor + 1] === ">") {
				cursor += 2;
				closed = true;
				break;
			}

			const start = cursor;
			while (cursor < htmlText.length && !/[\s=/>]/.test(htmlText[cursor]!)) cursor++;
			if (cursor === start) {
				cursor++;
				continue;
			}
			const name = htmlText.slice(start, cursor);
			let value: Span | undefined;
			let probe = cursor;
			while (/\s/.test(htmlText[probe] ?? "")) probe++;
			if (htmlText[probe] === "=") {
				cursor = probe + 1;
				while (/\s/.test(htmlText[cursor] ?? "")) cursor++;
				const quote =
					htmlText[cursor] === "'" || htmlText[cursor] === '"' ? htmlText[cursor] : null;
				if (quote) {
					cursor++;
					const valueStart = cursor;
					while (cursor < htmlText.length && htmlText[cursor] !== quote) cursor++;
					value = { start: valueStart, end: cursor };
					if (cursor < htmlText.length) cursor++;
				} else {
					const valueStart = cursor;
					while (cursor < htmlText.length && !/[\s>]/.test(htmlText[cursor]!)) cursor++;
					value = { start: valueStart, end: cursor };
				}
			}
			attributes.push({ name, start, end: cursor, value });
		}
		tags.push({ start: tagStart, end: cursor, attributes });
		index = closed ? cursor : htmlText.length;
	}

	return tags;
}

/** Every attribute of every tag. Pass a body with holes masked. */
export function htmlAttributes(htmlText: string): HtmlAttribute[] {
	return htmlTags(htmlText).flatMap((tag) => tag.attributes);
}

export interface DatastarModifier {
	name: string;
	args: string[];
	/** Offset of the name within the attribute name. */
	start: number;
	/** End of its args within the attribute name. */
	end: number;
}

/** Splits `data-<plugin>[:key][__mod[.arg]...]`. */
export function parseDatastarName(name: string) {
	const rest = name.slice("data-".length);
	const modAt = rest.indexOf("__");
	const head = modAt === -1 ? rest : rest.slice(0, modAt);
	const keyAt = head.indexOf(":");
	const modifiers: DatastarModifier[] = [];
	if (modAt !== -1) {
		let at = "data-".length + modAt;
		for (const part of rest.slice(modAt).split("__")) {
			if (part) {
				const [modName, ...args] = part.split(".");
				modifiers.push({ name: modName!, args, start: at, end: at + part.length });
			}
			at += part.length + 2;
		}
	}
	return {
		plugin: keyAt === -1 ? head : head.slice(0, keyAt),
		key: keyAt === -1 ? undefined : head.slice(keyAt + 1),
		modifiers,
		modifierText: modAt === -1 ? "" : rest.slice(modAt),
	};
}

const camel = (name: string) => name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** The root signal of a key such as `user.name` or `my-count`. */
const rootOf = (key: string) => camel(key.split(".")[0]!);

/** Plugins whose `:key` or plain value names a signal they create. */
const namingPlugins = new Set(["bind", "ref", "indicator", "match-media"]);
/** Plugins that take an object of new signals as their value. */
const objectPlugins = new Set(["signals", "computed"]);
/** Plugins that can declare signals at all. */
export const declaringPlugins = new Set([...namingPlugins, ...objectPlugins]);

/** The top-level keys of an object literal such as `{a: 1, 'b-c': {d: 2}}`. */
export function objectKeys(source: string): string[] {
	const keys: string[] = [];
	const text = source.trim();
	if (!text.startsWith("{")) return keys;
	let depth = 0;
	let expectKey = false;
	let i = 0;
	while (i < text.length) {
		const ch = text[i]!;
		if (ch === "{" || ch === "[" || ch === "(") {
			depth++;
			if (depth === 1) expectKey = true;
			i++;
		} else if (ch === "}" || ch === "]" || ch === ")") {
			depth--;
			i++;
		} else if (ch === "," && depth === 1) {
			expectKey = true;
			i++;
		} else if (ch === "'" || ch === '"' || ch === "`") {
			let j = i + 1;
			while (j < text.length && text[j] !== ch) j += text[j] === "\\" ? 2 : 1;
			if (depth === 1 && expectKey) {
				keys.push(text.slice(i + 1, j));
				expectKey = false;
			}
			i = j + 1;
		} else if (depth === 1 && expectKey && /[A-Za-z_$]/.test(ch)) {
			const match = /^[\w$-]+/.exec(text.slice(i))!;
			keys.push(match[0]);
			expectKey = false;
			i += match[0].length;
		} else {
			i++;
		}
	}
	return keys;
}

/** The signals one attribute declares. */
export function signalsDeclaredBy(attribute: HtmlAttribute, htmlText: string): string[] {
	if (!attribute.name.startsWith("data-")) return [];
	const { plugin, key } = parseDatastarName(attribute.name);
	if (!declaringPlugins.has(plugin)) return [];
	if (key) return [rootOf(key)];
	const value = attribute.value ? htmlText.slice(attribute.value.start, attribute.value.end) : "";
	if (objectPlugins.has(plugin)) return objectKeys(value).map(rootOf);
	const name = value.trim();
	return /^[A-Za-z_][\w.-]*$/.test(name) ? [rootOf(name)] : [];
}

/** Every signal declared in one template body, in order of first appearance. */
export function declaredSignals(htmlText: string): string[] {
	const { masked } = maskHoles(htmlText);
	const out = new Set<string>();
	for (const attribute of htmlAttributes(masked))
		for (const signal of signalsDeclaredBy(attribute, masked)) out.add(signal);
	return [...out];
}

/** Blanks out the string literals in an expression, keeping offsets. */
function maskStrings(expression: string): string {
	return expression.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, (s) =>
		" ".repeat(s.length),
	);
}

/** A `$signal` used in a Datastar expression: its root name and where it sits in the body. */
export interface SignalUse extends Span {
	name: string;
}

/** Every `$signal` used in the values of Datastar attributes. Holes are skipped. */
export function signalUses(htmlText: string): SignalUse[] {
	const { masked } = maskHoles(htmlText);
	const uses: SignalUse[] = [];
	for (const attribute of htmlAttributes(masked)) {
		if (!attribute.name.startsWith("data-") || !attribute.value) continue;
		const { start, end } = attribute.value;
		const expression = maskStrings(masked.slice(start, end));
		for (const match of expression.matchAll(/(?<![\w$])\$([A-Za-z_]\w*)/g)) {
			const at = start + match.index!;
			uses.push({ name: match[1]!, start: at, end: at + match[0].length });
		}
	}
	return uses;
}

/**
 * Whether one of the body's holes could add a signal we cannot see: one between tags (it can
 * render more HTML), one among a tag's attributes, or one inside a declaring attribute's value.
 */
export function holeCouldDeclare(htmlText: string): boolean {
	const { masked, holes } = maskHoles(htmlText);
	if (holes.length === 0) return false;
	const tags = htmlTags(masked);
	return holes.some((hole) => {
		const tag = tags.find((t) => hole.start > t.start && hole.start < t.end);
		if (!tag) return true;
		const attribute = tag.attributes.find((a) => hole.start >= a.start && hole.start < a.end);
		if (!attribute?.value || hole.start < attribute.value.start) return true;
		if (!attribute.name.startsWith("data-")) return false;
		return declaringPlugins.has(parseDatastarName(attribute.name).plugin);
	});
}
