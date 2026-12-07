/** The opening of a Postgres dollar quote: `$$` or `$tag$`. */
const DOLLAR_TAG = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/;

const isWord = (char: string | undefined) => char !== undefined && /[A-Za-z0-9_$]/.test(char);

/** Whether the `'` at `i` opens a Postgres escape string, `E'...'`, where a backslash escapes. */
const isEscapeString = (sql: string, i: number) =>
	(sql[i - 1] === "E" || sql[i - 1] === "e") && !isWord(sql[i - 2]);

/**
 * Where the text that starts at `i` and holds no SQL of its own ends: a string
 * (`'it''s'`, Postgres' `E'it\'s'` and `$$ ... $$` or `$tag$ ... $tag$`), a
 * quoted name, or a `--` or block comment. `i` itself when none starts there.
 * One left open ends with the text.
 */
export const skipQuoted = (sql: string, i: number): number => {
	const char = sql[i];
	if (char === "'" || char === '"') {
		const escapes = char === "'" && isEscapeString(sql, i);
		let end = i + 1;
		while (end < sql.length) {
			if (escapes && sql[end] === "\\") end += 2;
			else if (sql[end] !== char) end++;
			else if (sql[end + 1] === char) end += 2;
			else return end + 1;
		}
		return sql.length;
	}
	if (char === "-" && sql[i + 1] === "-") {
		const end = sql.indexOf("\n", i);
		return end === -1 ? sql.length : end;
	}
	if (char === "/" && sql[i + 1] === "*") {
		const end = sql.indexOf("*/", i + 2);
		return end === -1 ? sql.length : end + 2;
	}
	if (char === "$" && !isWord(sql[i - 1])) {
		const tag = DOLLAR_TAG.exec(sql.slice(i, i + 64))?.[0];
		if (tag) {
			const end = sql.indexOf(tag, i + tag.length);
			return end === -1 ? sql.length : end + tag.length;
		}
	}
	return i;
};
