/**
 * Pages rendered with `html` and driven by Datastar: `page(...)`, its
 * `action(...)`s, the `Datastar` helpers and `js()`. The `html` helpers and
 * `redirect` are here too, so a page file imports from one place.
 *
 * ```ts
 * import { action, Datastar, html, page } from "spacefn/datastar";
 * ```
 */
export { escapeHtml, html, Html, js, once, raw, type HtmlValue } from "./html.ts";
export {
	Datastar,
	type DatastarEvent,
	type PatchElementsOptions,
	type PatchMode,
	type WatchOutput,
} from "./pages/datastar.ts";
export { redirect } from "./http/respond.ts";
export {
	action,
	actionUrl,
	page,
	type Action,
	type ActionMethod,
	type ActionContext,
	type ActionError,
	type Issue,
	type Page,
	type PageContext,
	type PageDefinition,
} from "./pages/page.ts";
