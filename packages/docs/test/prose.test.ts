import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "vitest";

const read = (path: string) => readFileSync(resolve(import.meta.dirname, "..", path), "utf8");

test("reader.css carries the Kit's Prose as it is; run `pnpm prose` to sync it", () => {
	const kit = read("../spacefn/src/kit/components/typography/typography.css");
	const copy = /\/\* Prose: copied from[^\n]*\n([\s\S]*)\/\* end Prose \*\//.exec(
		read("assets/reader.css"),
	);
	expect(copy?.[1]).toBe(kit);
});
