/** Go to definition across an App: routes to Pages, Queries to handlers, names to classes. */
import * as path from "node:path";

import { type AppIndex, type Place, pageForHref } from "../lib/appIndex";

/** Where a link points, or where a name is declared, from `offset` in `filePath`. */
export function navigate(
	index: AppIndex,
	filePath: string,
	text: string,
	offset: number,
): Place | null {
	let start = offset;
	while (start > 0 && /[\w$]/.test(text[start - 1]!)) start--;
	let end = offset;
	while (end < text.length && /[\w$]/.test(text[end]!)) end++;
	const word = text.slice(start, end);
	const here = (place: Place) => place.file === filePath && place.offset === start;

	const href = hrefAt(text, offset);
	if (href !== null) {
		const page = pageForHref(index.pages, href);
		return page ? { file: page.file, offset: 0 } : null;
	}
	if (!word) return null;

	if (/\bAppRoute\s*\.\s*$/.test(text.slice(Math.max(0, start - 40), start))) {
		const page = index.pages.find((p) => p.tag === word);
		if (page) return { file: page.file, offset: 0 };
	}

	const api = index.api.get(word);
	if (api) {
		if (api.handler && !here(api.handler)) return api.handler;
		return here(api.declared) ? null : api.declared;
	}
	const declared = index.classes.get(word)?.declared;
	return declared && !here(declared) ? declared : null;
}

/** The path in a string at `offset` when the string is a link: `href`, or a Visit's `to`. */
export function hrefAt(text: string, offset: number): string | null {
	const before = text.slice(Math.max(0, offset - 200), offset);
	const open =
		/(?:\bhref\s*=\s*|["']href["']\s*,\s*|\bhref\s*:\s*|\bto\s*:\s*)(["'`])(\/[^"'`\s]*)$/.exec(
			before,
		);
	if (!open) return null;
	const rest = /^[^"'`\s]*/.exec(text.slice(offset))![0];
	return open[2]! + rest;
}

export interface Lens {
	offset: number;
	title: string;
	command: string;
	args: unknown[];
}

/** `database/<db>/migrations/<file>.ts`. */
const MIGRATION = /[\\/]database[\\/]([^\\/]+)[\\/]migrations[\\/][^\\/_][^\\/]*\.ts$/;

/** CodeLenses: Pretend · Run on a migration, Open in Observe on Pages and Queries. */
export function lenses(index: AppIndex | null, filePath: string, text: string): Lens[] {
	const migration = MIGRATION.exec(filePath);
	if (migration) {
		const at = Math.max(0, text.search(/export\s+default\b/));
		const args = { file: filePath, db: migration[1] };
		return [
			{
				offset: at,
				title: "Pretend",
				command: "spacefn.migrate",
				args: [{ ...args, pretend: true }],
			},
			{ offset: at, title: "Run", command: "spacefn.migrate", args: [args] },
		];
	}
	if (!index) return [];
	const out: Lens[] = [];
	const page = index.pages.find((p) => path.resolve(p.file) === path.resolve(filePath));
	if (page) {
		const at = text.search(/export\s+default\b/);
		out.push({
			offset: Math.max(0, at),
			title: "Open in Observe",
			command: "spacefn.openObserve",
			args: [{ file: filePath, search: page.path.split("/:")[0] || "/" }],
		});
	}
	for (const api of index.api.values())
		if (api.kind === "Query" && api.declared.file === filePath) {
			const lineStart = text.lastIndexOf("\n", api.declared.offset) + 1;
			out.push({
				offset: lineStart,
				title: "Open in Observe",
				command: "spacefn.openObserve",
				args: [{ file: filePath, search: api.name }],
			});
		}
	return out;
}
