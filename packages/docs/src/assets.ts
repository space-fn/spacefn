// The reader's own files, served under its base at `_/`: its styles and script, spacefn-diagram's,
// and the sidebar's Tabler icons, all from this package's install, so nothing loads from a CDN.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Where the reader's own files are served, under its base. */
export const ASSETS = "_/";

/** spacefn-diagram's served script and stylesheet, which draw a page's `mermaid` blocks. */
export const DIAGRAM_SCRIPT = "diagram.js";
export const DIAGRAM_STYLE = "diagram.css";

const require = createRequire(import.meta.url);
const ASSET_DIR = fileURLToPath(new URL("../assets/", import.meta.url));
const TABLER_DIR = join(dirname(require.resolve("@tabler/icons/package.json")), "icons");
// Joined, not resolved: `space gen` runs at install, before spacefn-diagram's `dist` is built.
const DIAGRAM_DIR = join(dirname(require.resolve("spacefn-diagram/package.json")), "dist");

/** A sidebar icon's served name, from a Tabler name: `-filled` names the filled set. */
export const iconAsset = (name: string): string => {
	const filled = name.endsWith("-filled");
	return `icons/${filled ? "filled" : "outline"}/${filled ? name.slice(0, -"-filled".length) : name}.svg`;
};

const ICON = /^icons\/(outline|filled)\/[a-z0-9-]+\.svg$/;

/** The file on disk for a served name, or null for a name that isn't one of the reader's. */
export const assetFile = (name: string): string | null => {
	if (name === "reader.css" || name === "reader.js") return join(ASSET_DIR, name);
	if (name === DIAGRAM_SCRIPT) return join(DIAGRAM_DIR, "browser.js");
	if (name === DIAGRAM_STYLE) return join(DIAGRAM_DIR, "diagram.css");
	if (ICON.test(name)) return join(TABLER_DIR, name.slice("icons/".length));
	return null;
};
