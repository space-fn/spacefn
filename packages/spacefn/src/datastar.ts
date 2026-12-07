/**
 * Endpoints that answer with `html` and are driven by Datastar: the
 * `Datastar` helpers and `js()`. The `html` helpers and `redirect` are here
 * too, so a route file imports from one place.
 *
 * ```ts
 * import { Datastar, html } from "spacefn/datastar";
 * export default Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed(html`<h1>Hi</h1>`));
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
