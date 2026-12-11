/**
 * `spacefn/datastar`: Endpoints driven by Datastar, which answer with HTML
 * from `spacefn/html` and patch it into the page.
 *
 * ```ts
 * import { Datastar } from "spacefn/datastar";
 * import { html } from "spacefn/html";
 * ```
 */
export {
	Datastar,
	type DatastarEvent,
	type PatchElementsOptions,
	type PatchMode,
	type WatchOutput,
} from "./pages/datastar.ts";
