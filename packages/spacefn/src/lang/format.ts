/**
 * The subset of ICU MessageFormat that Translations are written in:
 * `{name}`, `{n, number}`, `{n, plural, one {# item} other {# items}}` (with
 * `=0` cases and `#` for the number) and `{x, select, a {...} other {...}}`.
 * `'` quotes a literal `{`, `}` or `#`, and `''` is one `'`. Parsed once per
 * text and cached.
 */

export type Part =
	| string
	| { readonly kind: "arg"; readonly name: string }
	| { readonly kind: "number"; readonly name: string }
	| { readonly kind: "hash" }
	| {
			readonly kind: "plural" | "select";
			readonly name: string;
			readonly cases: Readonly<Record<string, readonly Part[]>>;
	  };

/** A Translation that doesn't parse. */
export class MessageSyntaxError extends Error {
	override readonly name = "MessageSyntaxError";
}

const NAME = /^[A-Za-z_][\w.-]*$/;

export const parse = (text: string): readonly Part[] => {
	let at = 0;
	const fail = (what: string): never => {
		throw new MessageSyntaxError(`${what} at ${at} in "${text}"`);
	};
	const skipSpace = () => {
		while (/\s/.test(text[at] ?? "")) at++;
	};
	const word = () => {
		skipSpace();
		const start = at;
		while (at < text.length && !/[\s,{}]/.test(text[at]!)) at++;
		return text.slice(start, at);
	};
	const expect = (char: string) => {
		skipSpace();
		if (text[at] !== char) fail(`Expected "${char}"`);
		at++;
	};

	const message = (inPlural: boolean, nested: boolean): Part[] => {
		const parts: Part[] = [];
		let literal = "";
		const flush = () => {
			if (literal) parts.push(literal);
			literal = "";
		};
		while (at < text.length) {
			const char = text[at]!;
			if (char === "'") {
				const next = text[at + 1];
				if (next === "'") {
					literal += "'";
					at += 2;
				} else if (next === "{" || next === "}" || (inPlural && next === "#")) {
					const end = text.indexOf("'", at + 1);
					literal += text.slice(at + 1, end === -1 ? text.length : end);
					at = end === -1 ? text.length : end + 1;
				} else {
					literal += char;
					at++;
				}
			} else if (char === "{") {
				flush();
				at++;
				parts.push(argument());
			} else if (char === "}") {
				if (!nested) fail('Unmatched "}"');
				break;
			} else if (char === "#" && inPlural) {
				flush();
				parts.push({ kind: "hash" });
				at++;
			} else {
				literal += char;
				at++;
			}
		}
		flush();
		return parts;
	};

	const argument = (): Part => {
		const name = word();
		if (!NAME.test(name)) fail(`"${name}" is not an argument name`);
		skipSpace();
		if (text[at] === "}") {
			at++;
			return { kind: "arg", name };
		}
		expect(",");
		const type = word();
		skipSpace();
		if (type === "number") {
			expect("}");
			return { kind: "number", name };
		}
		if (type !== "plural" && type !== "select") fail(`"${type}" is not plural, select or number`);
		expect(",");
		const cases: Record<string, readonly Part[]> = {};
		for (;;) {
			skipSpace();
			if (text[at] === "}") break;
			const key = word();
			if (!key) fail("Expected a case");
			expect("{");
			cases[key] = message(type === "plural", true);
			expect("}");
		}
		at++;
		if (!Object.hasOwn(cases, "other")) fail(`{${name}, ${type}} has no "other" case`);
		return { kind: type as "plural" | "select", name, cases };
	};

	return message(false, false);
};

/** The arguments a Translation takes, by name: for codegen's types. */
export const argumentsOf = (
	parts: readonly Part[],
	found: Map<string, "number" | "string" | "any"> = new Map(),
): Map<string, "number" | "string" | "any"> => {
	for (const part of parts) {
		if (typeof part === "string" || part.kind === "hash") continue;
		const type = part.kind === "arg" ? "any" : part.kind === "select" ? "string" : "number";
		const seen = found.get(part.name);
		found.set(part.name, seen && seen !== "any" ? seen : type);
		if ("cases" in part) for (const inner of Object.values(part.cases)) argumentsOf(inner, found);
	}
	return found;
};

const cache = new Map<string, readonly Part[]>();
const plurals = new Map<string, Intl.PluralRules>();
const numbers = new Map<string, Intl.NumberFormat>();

const memo = <A>(map: Map<string, A>, key: string, make: () => A): A => {
	let value = map.get(key);
	if (value === undefined) map.set(key, (value = make()));
	return value;
};

/** `text` parsed, from the cache. */
export const compile = (text: string): readonly Part[] => memo(cache, text, () => parse(text));

export type Values = Readonly<Record<string, unknown>>;

/**
 * `record[key]` when it is the record's own: a value named `constructor` or
 * `toString` mustn't find what every object inherits.
 */
const own = <A>(record: Readonly<Record<string, A>>, key: string): A | undefined =>
	Object.hasOwn(record, key) ? record[key] : undefined;

/** The number a plural or `{n, number}` was given, or none: a value that is missing or isn't one. */
const numberOf = (value: unknown): number | undefined => {
	if (value === undefined || value === null || value === "") return undefined;
	const n = Number(value);
	return Number.isNaN(n) ? undefined : n;
};

/** The plural a `#` stands in: its argument's name, and its number when it was given one. */
interface Count {
	readonly name: string;
	readonly n: number | undefined;
}

const render = (parts: readonly Part[], values: Values, locale: string, count?: Count): string => {
	let out = "";
	for (const part of parts) {
		if (typeof part === "string") out += part;
		else if (part.kind === "arg") {
			const value = own(values, part.name);
			out += value === undefined || value === null ? `{${part.name}}` : `${value as string}`;
		} else if (part.kind === "hash" || part.kind === "number") {
			const name = part.kind === "hash" ? (count?.name ?? "#") : part.name;
			const value = part.kind === "hash" ? count?.n : numberOf(own(values, part.name));
			// Without a number it shows the argument, as a plain `{name}` does: the mistake, not "NaN".
			out +=
				value === undefined
					? `{${name}}`
					: memo(numbers, locale, () => new Intl.NumberFormat(locale)).format(value);
		} else if (part.kind === "plural") {
			const n = numberOf(own(values, part.name));
			const category =
				n === undefined
					? "other"
					: memo(plurals, locale, () => new Intl.PluralRules(locale)).select(n);
			const chosen = own(part.cases, `=${n}`) ?? own(part.cases, category) ?? part.cases.other!;
			out += render(chosen, values, locale, { name: part.name, n });
		} else {
			const chosen = own(part.cases, String(own(values, part.name))) ?? part.cases.other!;
			out += render(chosen, values, locale, count);
		}
	}
	return out;
};

/** `text` with `values` put in, plurals chosen and numbers written as `locale` does. */
export const format = (text: string, values: Values = {}, locale = "en"): string =>
	render(compile(text), values, locale);
