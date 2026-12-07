import { describe, expect, test } from "vitest";
import { getCSSLanguageService } from "vscode-css-languageservice";
import { TextDocument } from "vscode-languageserver-textdocument";

import { colorPresentations, documentColors } from "./colors";

const cssLS = getCSSLanguageService();

describe("colours in embedded CSS", () => {
	const text = "const s = css`:root { --bg: light-dark(#fff, #000); }`;";
	const doc = TextDocument.create("file:///a.ts", "typescript", 1, text);

	test("finds both colours of a light-dark pair at their places in the host", () => {
		const found = documentColors(cssLS, doc).map((c) => doc.getText(c.range));
		expect(found).toEqual(["#fff", "#000"]);
	});

	test("rewrites a picked colour at its place in the host", () => {
		const [first] = documentColors(cssLS, doc);
		const options = colorPresentations(
			cssLS,
			doc,
			{ red: 1, green: 0, blue: 0, alpha: 1 },
			first!.range,
		);
		const hex = options.find((o) => o.label === "#ff0000");
		expect(doc.getText(hex!.textEdit!.range)).toBe("#fff");
	});
});
