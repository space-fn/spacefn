import { SqlError } from "./error.ts";
import { skipQuoted } from "./lex.ts";
export interface NamedSql {
	/** The SQL with each `:name` replaced by `?`. */
	sql: string;
	/** Parameter names in the order their placeholders appear. A name may repeat. */
	names: string[];
}

/**
 * Rewrites `:name` placeholders to `?` so the database binds them by position.
 * Placeholders inside strings (Postgres' `$$ ... $$` and `E'...'` too), quoted
 * names and comments are left alone. Positional
 * `?` is rejected, so every value has a name.
 */
export function namedParams(sql: string): NamedSql {
	let out = "";
	const names: string[] = [];
	let i = 0;
	while (i < sql.length) {
		const char = sql[i] as string;
		const end = skipQuoted(sql, i);
		if (end > i) {
			out += sql.slice(i, end);
			i = end;
			continue;
		}
		if (char === "?") {
			throw new SqlError(
				"PARAM_POSITIONAL",
				"Use named parameters (:name) instead of ? in queries",
				{
					hint: "Give every value a name. For Postgres' jsonb ? operator, write jsonb_exists(column, :key).",
				},
			);
		}
		if (char === ":" && /[A-Za-z_]/.test(sql[i + 1] ?? "") && sql[i - 1] !== ":") {
			const match = /^[A-Za-z_]\w*/.exec(sql.slice(i + 1)) as RegExpExecArray;
			names.push(match[0]);
			out += "?";
			i += 1 + match[0].length;
			continue;
		}
		out += char;
		i++;
	}
	return { sql: out, names };
}
