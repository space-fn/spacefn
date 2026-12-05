/**
 * The `/__space` page that `space dev` serves: one place that links every
 * tool the framework adds to the dev server, so new ones have a home too.
 */
import { html, raw, type Html } from "../../html.ts";
import * as Ui from "../html.ts";
import type { IconName } from "../icons/names.ts";

/** Where `space dev` lists its tools. Everything the framework serves lives under it. */
export const SPACE_PATH = "/__space";

/** A tool on the `/__space` page. Without `path`, `hint` says how to turn it on. */
export interface SpaceTool {
	readonly title: string;
	readonly description: string;
	readonly icon: IconName;
	readonly path?: string;
	readonly hint?: string;
}

const STYLE = `
.space { max-inline-size: 44rem; margin-inline: auto; padding: 3rem 1.25rem; display: grid; gap: 1.5rem; }
.space-top { display: flex; align-items: start; justify-content: space-between; gap: 1rem; }
.space-top h1 { margin: 0; font-size: 1.5rem; font-weight: 600; }
.space-top p { margin: 0.25rem 0 0; color: var(--muted-foreground); }
.space a.ui-item { color: inherit; text-decoration: none; }
.space a.ui-item:hover { background: var(--accent); }
.space a.ui-item:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.space .ui-item[aria-disabled="true"] { color: var(--muted-foreground); }
.space .ui-item-actions > .ui-icon { inline-size: 1rem; block-size: 1rem; color: var(--muted-foreground); }
.space code { font-family: var(--font-mono); font-size: 0.8125rem; }
`;

const tool = (t: SpaceTool) => {
	const body = html`<div class="ui-item-media">${Ui.icon(t.icon)}</div>
		<div class="ui-item-content">
			<div class="ui-item-title">${t.title} ${t.path ? html`<code>${t.path}</code>` : ""}</div>
			<p class="ui-item-description">${t.description}</p>
			${t.hint ? html`<p class="ui-item-description">${t.hint}</p>` : ""}
		</div>`;
	return html`<div role="listitem">
		${
			t.path
				? html`<a class="ui-item" data-variant="outline" href="${t.path}"
						>${body}
						<div class="ui-item-actions">${Ui.icon("chevron-right")}</div></a
					>`
				: html`<div class="ui-item" data-variant="outline" aria-disabled="true">${body}</div>`
		}
	</div>`;
};

/** The URLs Vite serves the Kit's stylesheets and client script at. */
export interface SpaceUrls {
	readonly css: ReadonlyArray<string>;
	readonly client: string;
}

/** A `/__space` page: the Kit's styles and script, a heading with the theme toggle, then `body`. */
export const spaceDocument = (o: {
	readonly urls: SpaceUrls;
	readonly title: string;
	readonly intro: Html;
	readonly style?: string;
	readonly script?: string;
	readonly body: Html;
}): Html =>
	html`<!doctype html>
		<html lang="en">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>${o.title}</title>
				${Ui.themeHead()}
				${o.urls.css.map((href) => html`<link rel="stylesheet" href="${href}" />`)}
				<style>
					${raw(STYLE + (o.style ?? ""))}
				</style>
				<script type="module">
					import { defineUi } from ${raw(JSON.stringify(o.urls.client))};
					defineUi();
					${raw(o.script ?? "")}
				</script>
			</head>
			<body>
				<main class="space">
					<header class="space-top">
						<div>
							<h1>${o.title}</h1>
							<p>${o.intro}</p>
						</div>
						${Ui.themeToggle({})}
					</header>
					${o.body}
				</main>
			</body>
		</html>`;

/** The `/__space` page. */
export const spaceHome = (urls: SpaceUrls, tools: ReadonlyArray<SpaceTool>): Html =>
	spaceDocument({
		urls,
		title: "Space",
		intro: html`The tools <code>space dev</code> adds to your App. They're never in a build.`,
		body: html`<div class="ui-item-group" role="list">${tools.map(tool)}</div>`,
	});
