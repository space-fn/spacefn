// Copies the Kit's Prose (spacefn's typography.css) into assets/reader.css, between its
// Prose markers. The reader can't import the Kit at runtime, so it ships this copy;
// test/prose.test.ts fails while the two differ.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const here = resolve(import.meta.dirname, "..");
const kit = resolve(here, "../spacefn/src/kit/components/typography/typography.css");
const reader = resolve(here, "assets/reader.css");

const START = "/* Prose: copied from spacefn's typography.css by scripts/prose.ts; don't edit */\n";
const END = "/* end Prose */";

const css = readFileSync(reader, "utf8");
const from = css.indexOf(START) + START.length;
const to = css.indexOf(END);
if (from < START.length || to < from) throw new Error("reader.css has no Prose markers");
writeFileSync(reader, css.slice(0, from) + readFileSync(kit, "utf8") + css.slice(to));
