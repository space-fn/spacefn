import { describe, expect, test } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";

import { datastarHover } from "./datastarHover";
import { hover } from "./hover";
import type { LanguageDeps, SchemaInfo } from "./types";

const schema: SchemaInfo = {
	tables: ["users"],
	columns: new Map([["users", [{ name: "id", type: "integer" }]]]),
};

function makeDeps(): LanguageDeps {
	return {
		htmlLS: {} as LanguageDeps["htmlLS"],
		cssLS: {} as LanguageDeps["cssLS"],
		htmlService: {} as LanguageDeps["htmlService"],
		getSchema: async () => schema,
		datastarDocs: {},
		datastarActionDocs: {},
		readDir: async () => [],
		readFile: async () => "",
		joinPath: (...p) => p.join("/"),
	};
}

describe("LanguageDeps contract", () => {
	test("schema injected", async () => {
		const deps = makeDeps();
		const s = await deps.getSchema("a", "b");
		expect(s.tables).toContain("users");
	});
	test("fs injection works", async () => {
		const deps = makeDeps();
		expect(await deps.readDir("/x")).toEqual([]);
		expect(deps.joinPath("a", "b")).toBe("a/b");
	});
});

describe("datastarHover", () => {
	const hoverAt = (markup: string, needle: string) => {
		const text = `const v = html\`${markup}\`;`;
		const doc = TextDocument.create("file:///v.ts", "typescript", 1, text);
		const contentStart = text.indexOf("`") + 1;
		const end = text.lastIndexOf("`");
		const offset = text.indexOf(needle) + 1;
		const result = datastarHover(doc, text.slice(contentStart, end), contentStart, offset);
		return (
			result && {
				value: (result.contents as { value: string }).value,
				text: doc.getText(result.range!),
			}
		);
	};

	test("documents the plugin under the cursor", () => {
		const result = hoverAt('<button data-on:click__debounce.300ms="x">', "on:click");
		expect(result?.value).toContain("**data-on** · Datastar");
		expect(result?.text).toBe("data-on:click");
	});

	test("documents the modifier under the cursor, with its args", () => {
		const result = hoverAt('<button data-on:click__debounce.300ms="x">', "debounce");
		expect(result?.value).toContain("**__debounce** · Datastar modifier");
		expect(result?.value).toContain("**Args:**");
		expect(result?.text).toBe("__debounce.300ms");
	});

	test("says nothing on plain attributes or values", () => {
		expect(hoverAt('<div class="x" data-variant="y">', "class")).toBeNull();
		expect(hoverAt('<div data-variant="y">', "variant")).toBeNull();
		expect(hoverAt('<div data-show="$open">', "$open")).toBeNull();
	});
});

describe("hover on theme tokens", () => {
	test("shows a token's value, source and swatches in CSS", async () => {
		const { getCSSLanguageService } = await import("vscode-css-languageservice");
		const { TextDocument } = await import("vscode-languageserver-textdocument");
		const text = "css`a { color: var(--primary); }`";
		const doc = TextDocument.create("file:///a.ts", "typescript", 1, text);
		const offset = text.indexOf("primary");
		const deps = {
			...makeDeps(),
			cssLS: getCSSLanguageService(),
			kit: () => ({
				classes: new Map(),
				tokens: new Map([
					[
						"--primary",
						{ name: "--primary", value: "light-dark(#000, #fff)", source: "app/theme.css" },
					],
				]),
			}),
		};
		const found = await hover(
			{ doc, text, offset, filePath: "/a.ts", isJsTs: true, position: doc.positionAt(offset) },
			deps,
		);
		const value = (found!.contents as { value: string }).value;
		expect(value).toContain("**--primary** · app/theme.css");
		expect(value).toContain("dark `#ffffffff`");
	});
});
