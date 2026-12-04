import type { Hover, Position } from "vscode-languageserver/node";

import { resolveDbDir } from "../diagnostics/embedded";
import { kitHover } from "../kit/assist";
import { allTokens, tokenDoc } from "../kit/tokens";
import { cssRegionAt } from "../lib/cssRegions";
import { maskHoles } from "../lib/datastar";
import { findHtmlTemplateRange, wordRangeAt } from "../lib/helpers";
import { qualifierBefore, resolveSymbol, scopesAt, statementAt } from "../lib/sqlScope";
import { datastarHover } from "./datastarHover";
import type { LanguageCtx, LanguageDeps, SchemaInfo } from "./types";

/** Hover for CSS/HTML/DataStar templates and SQL schema. */
export async function hover(ctx: LanguageCtx, deps: LanguageDeps): Promise<Hover | null> {
	const { cssLS, htmlLS, htmlService, getSchema, datastarActionDocs } = deps;
	const text = ctx.text;
	const offset = ctx.offset;
	const filePath = ctx.filePath;
	const isJsTs = ctx.isJsTs;
	const tpl = isJsTs ? findHtmlTemplateRange(text, offset) : null;
	const css = isJsTs ? cssRegionAt(text, offset) : null;
	const kit = isJsTs ? (deps.kit?.(filePath) ?? null) : null;
	const kitInfo = kit ? kitHover(kit, ctx.doc, text, offset) : null;
	if (kitInfo) return kitInfo;
	if (css) {
		const token = tokenHover(ctx, deps, css.start, css.end);
		if (token) return token;
		const position = css.doc.positionAt(offset - css.start);
		const found = cssLS.doHover(css.doc, position, cssLS.parseStylesheet(css.doc));
		if (!found) return null;
		const toHost = (p: Position) => ctx.doc.positionAt(css.start + css.doc.offsetAt(p));
		const range = found.range && {
			start: toHost(found.range.start),
			end: toHost(found.range.end),
		};
		return { ...found, range } as Hover;
	}
	if (tpl && offset >= tpl.contentStart && offset <= tpl.end) {
		const htmlText = text.slice(tpl.contentStart, tpl.end);
		const datastar = datastarHover(ctx.doc, htmlText, tpl.contentStart, offset);
		if (datastar) return datastar;
		const { masked } = maskHoles(htmlText);
		const htmlDoc = htmlService.TextDocument.create("file:///embedded.html", "html", 1, masked);
		const pos = htmlDoc.positionAt(offset - tpl.contentStart);
		const htmlDocParsed = htmlLS.parseHTMLDocument(htmlDoc);
		const hover = htmlLS.doHover(htmlDoc, pos, htmlDocParsed);
		if (hover) return hover as any;
		// fallback: check if word is a DataStar attribute or action
		const wordRange2 = wordRangeAt(ctx.doc, ctx.position, /[a-zA-Z0-9_@:.-]+/);
		if (wordRange2) {
			const word2 = ctx.doc.getText(wordRange2);
			// check @actions
			for (const [action, info] of Object.entries(datastarActionDocs)) {
				if (word2.startsWith(action)) {
					const optList = info.options.length ? info.options.join(", ") : "none";
					return {
						contents: {
							kind: "markdown",
							value: `**${action}**\n\n${info.description}\n\n**Syntax:** \`${info.syntax}\`\n\n**Options:** ${optList}`,
						},
						range: wordRange2,
					};
				}
			}
		}
		return hover as any;
	}
	const stmt = statementAt(text, offset, filePath.endsWith(".sql"));
	if (!stmt) return null;
	const resolved = resolveDbDir(filePath);
	if (!resolved) return null;
	let schema: SchemaInfo;
	try {
		schema = await getSchema(resolved.dbDir, resolved.targetDb);
	} catch {
		return null;
	}
	const wordRange = wordRangeAt(ctx.doc, ctx.position, /\w/);
	if (!wordRange) return null;
	const word = ctx.doc.getText(wordRange);
	const wordStart = ctx.doc.offsetAt(wordRange.start);
	const scopes = scopesAt(stmt.sql, wordStart - stmt.start);
	const symbol = resolveSymbol(schema, scopes, word, qualifierBefore(text, wordStart));
	if (!symbol) return null;
	if (symbol.kind === "table") {
		const cols = schema.columns.get(symbol.table) ?? [];
		const colList = cols
			.map((c) => `- ${c.pk ? "🔑 " : ""}\`${c.name}\` ${c.type}${c.notnull ? " NOT NULL" : ""}`)
			.join("\n");
		return {
			contents: { kind: "markdown", value: `**table** \`${symbol.table}\`\n\n${colList}` },
			range: wordRange,
		};
	}
	const value = symbol.matches
		.map(({ table, column: col }) => {
			const flags = [col.pk ? "PK" : "", col.notnull ? "NOT NULL" : "nullable"]
				.filter(Boolean)
				.join(" · ");
			const def = col.defaultValue != null ? ` · DEFAULT ${col.defaultValue}` : "";
			return `**column** \`${table}.${col.name}\` : ${col.type} · ${flags}${def}`;
		})
		.join("\n\n");
	// SQL rejects this reference; say how to write it instead.
	const fixes = symbol.matches.map((m) => `\`${m.alias ?? m.table}.${m.column.name}\``);
	const ambiguous = symbol.ambiguous
		? `\n\n⚠️ Ambiguous: \`${word}\` is in more than one table here. Write ${fixes.join(" or ")}.`
		: "";
	return { contents: { kind: "markdown", value: value + ambiguous }, range: wordRange };
}

/** Hover for a `--token` in CSS between `start` and `end`: its value, source and swatches. */
function tokenHover(
	ctx: LanguageCtx,
	deps: LanguageDeps,
	start: number,
	end: number,
): Hover | null {
	const { text, offset } = ctx;
	let from = offset;
	while (from > start && /[\w-]/.test(text[from - 1]!)) from--;
	let to = offset;
	while (to < end && /[\w-]/.test(text[to]!)) to++;
	const name = text.slice(from, to);
	if (!name.startsWith("--")) return null;
	const tokens = allTokens(deps.kit?.(ctx.filePath) ?? null, deps.customProps ?? new Map());
	const token = tokens.get(name);
	if (!token) return null;
	return {
		contents: { kind: "markdown", value: tokenDoc(deps.cssLS, token) },
		range: { start: ctx.doc.positionAt(from), end: ctx.doc.positionAt(to) },
	};
}
