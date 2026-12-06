import { SqlError } from "./error.ts";
import { skipQuoted } from "./lex.ts";

const TRANSACTION_ERROR =
	"Transaction statements (BEGIN, COMMIT, ROLLBACK, END) are not allowed in migrations: " +
	"each statement runs in its own transaction.";

/**
 * Splits a SQL script into single statements. Respects single and double quotes,
 * `--` and `/* *\/` comments, Postgres's dollar quotes (`$$ ... $$`, `$body$ ... $body$`,
 * so functions and `DO` blocks stay whole) and `E'...'` strings, and the `BEGIN ... END` body
 * of a trigger or of a `BEGIN ATOMIC` function, so those stay whole. `CASE ... END` is counted
 * on its own, so it cannot close a body. A temporary table's `ON COMMIT` is not a transaction statement.
 * Transaction statements (`BEGIN`, `COMMIT`, `ROLLBACK`, `END`) are refused:
 * the runner wraps every statement in its own transaction.
 */
export function splitStatements(script: string): string[] {
	const statements: string[] = [];
	let current = "";
	let depth = 0;
	let caseDepth = 0;
	let i = 0;

	const isWordAt = (word: string, at: number) => {
		const before = script[at - 1];
		const after = script[at + word.length];
		const bounded = (c: string | undefined) => c === undefined || !/[A-Za-z0-9_]/.test(c);
		return (
			script.slice(at, at + word.length).toUpperCase() === word && bounded(before) && bounded(after)
		);
	};

	while (i < script.length) {
		const char = script[i] as string;

		// A string, quoted name, comment or dollar quote is one piece, keywords and semicolons included.
		const end = skipQuoted(script, i);
		if (end > i) {
			current += script.slice(i, end);
			i = end;
			continue;
		}
		if (isWordAt("CASE", i)) {
			caseDepth++;
		} else if (isWordAt("END", i)) {
			if (caseDepth > 0) caseDepth--;
			else if (depth > 0) depth--;
			else throw new SqlError("SQL_TRANSACTION", TRANSACTION_ERROR);
		} else if (isWordAt("BEGIN", i)) {
			// Only the BEGIN that opens a trigger's or a function's body starts a block.
			const atomic = /^begin\s+atomic\b/i.test(script.slice(i, i + 32));
			if (atomic || (depth === 0 && /create\s+trigger/i.test(current))) depth++;
			else throw new SqlError("SQL_TRANSACTION", TRANSACTION_ERROR);
		} else if (isWordAt("COMMIT", i) && /\bon\s+$/i.test(current)) {
			// ON COMMIT DROP, of a temporary table.
		} else if (isWordAt("COMMIT", i) || isWordAt("ROLLBACK", i)) {
			throw new SqlError("SQL_TRANSACTION", TRANSACTION_ERROR);
		}

		if (char === ";" && depth === 0) {
			const statement = current.trim();
			if (statement && statement.replace(/--[^\n]*/g, "").trim()) statements.push(statement);
			current = "";
			i++;
			continue;
		}
		current += char;
		i++;
	}

	const rest = current.trim();
	if (rest && rest.replace(/--[^\n]*/g, "").trim()) statements.push(rest);
	return statements;
}
