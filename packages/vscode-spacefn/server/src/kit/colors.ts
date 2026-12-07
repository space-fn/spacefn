/** Colour swatches and pickers for CSS embedded in JS/TS, so both colours of `light-dark()` show. */
import type * as cssService from "vscode-css-languageservice";
import type { TextDocument } from "vscode-languageserver-textdocument";
import type { Color, ColorInformation, ColorPresentation, Range } from "vscode-languageserver/node";

import { cssRegions } from "../lib/cssRegions";

/** Every colour in the file's CSS regions, with its range in the host file. */
export function documentColors(
	cssLS: cssService.LanguageService,
	doc: TextDocument,
): ColorInformation[] {
	return cssRegions(doc.getText()).flatMap((region) =>
		cssLS.findDocumentColors(region.doc, cssLS.parseStylesheet(region.doc)).map((info) => ({
			color: info.color,
			range: {
				start: doc.positionAt(region.start + region.doc.offsetAt(info.range.start)),
				end: doc.positionAt(region.start + region.doc.offsetAt(info.range.end)),
			},
		})),
	);
}

/** The ways to write `color` at `range` of the host file, from the CSS service. */
export function colorPresentations(
	cssLS: cssService.LanguageService,
	doc: TextDocument,
	color: Color,
	range: Range,
): ColorPresentation[] {
	const start = doc.offsetAt(range.start);
	const region = cssRegions(doc.getText()).find((r) => start >= r.start && start <= r.end);
	if (!region) return [];
	const toLocal = (p: Range["start"]) => region.doc.positionAt(doc.offsetAt(p) - region.start);
	const toHost = (p: Range["start"]) => doc.positionAt(region.start + region.doc.offsetAt(p));
	const local = { start: toLocal(range.start), end: toLocal(range.end) };
	return cssLS
		.getColorPresentations(region.doc, cssLS.parseStylesheet(region.doc), color, local)
		.map((p) => ({
			...p,
			textEdit: p.textEdit && {
				newText: p.textEdit.newText,
				range: { start: toHost(p.textEdit.range.start), end: toHost(p.textEdit.range.end) },
			},
			additionalTextEdits: undefined,
		}));
}
