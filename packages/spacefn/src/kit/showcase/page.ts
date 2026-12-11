/**
 * The `/__space/ui` showcase that `space dev` serves: every Kit component, drawn with
 * `spacefn/kit/html`, in sections with a sidebar to find them. The scheme
 * toggle in the top bar switches light and dark, and Customize docks the
 * theme editor beside the page; the App's `theme.css` comes after the Kit's, as on its Pages.
 */
import { html, raw, type Html } from "../../html.ts";
import * as Ui from "../html.ts";
import { blockSections } from "./blocks.ts";
import { dataSections } from "./data.ts";
import { EDITOR_SCRIPT, EDITOR_STYLE, themeEditor, themeEditorButton } from "./editor.ts";
import { formSections } from "./forms.ts";
import { actionSections, foundations } from "./foundations.ts";
import { type Category, navHtml, sectionHtml, STYLE } from "./frame.ts";
import { SPACE_PATH } from "./home.ts";
import { layoutSections, navigationSections } from "./navigation.ts";
import { feedbackSections, overlaySections } from "./overlays.ts";

const categories = (now: number): ReadonlyArray<Category> => [
	{ title: "Foundations", sections: foundations },
	{ title: "Actions", sections: actionSections },
	{ title: "Forms", sections: formSections },
	{ title: "Data", sections: dataSections(now) },
	{ title: "Feedback", sections: feedbackSections(now) },
	{ title: "Overlays", sections: overlaySections },
	{ title: "Navigation and layout", sections: [...navigationSections, ...layoutSections] },
	{ title: "Blocks", sections: blockSections(now) },
];

/** The demos' handlers, the filter and the scrollspy. */
const SCRIPT = `
document.addEventListener("click", (event) => {
	if (event.target.closest("[data-showcase-toast]"))
		toast({ title: "Saved", description: "The product is live.", variant: "success" });
});
// The chat demo: messages come in, go out, and older ones load above.
const bubble = (text, own) => {
	const group = document.createElement("div");
	group.className = "ui-bubble-group";
	group.setAttribute("role", "group");
	group.dataset.side = own ? "own" : "other";
	const one = document.createElement("div");
	one.className = "ui-bubble";
	one.textContent = text;
	group.append(one);
	return group;
};
document.addEventListener("click", (event) => {
	const incoming = event.target.closest("[data-showcase-incoming]");
	if (incoming)
		document.getElementById(incoming.dataset.showcaseIncoming).append(bubble("Another table checks out.", false));
});
document.addEventListener("submit", (event) => {
	const form = event.target.closest("[data-showcase-chat]");
	if (!form) return;
	event.preventDefault();
	const field = form.querySelector("textarea");
	const text = field.value.trim();
	if (text === "") return;
	document.getElementById(form.dataset.showcaseChat).append(bubble(text, true));
	field.value = "";
	field.dispatchEvent(new Event("input", { bubbles: true }));
});
document.addEventListener("loadolder", (event) => {
	const top = event.target.querySelector(".ui-message-scroller-top");
	setTimeout(() => top.after(bubble("An older message, loaded above.", false)), 400);
});

// The filter: hides specimens, sections and links that don't match.
const sections = [...document.querySelectorAll(".sc-section")];
const links = [...document.querySelectorAll(".sc-nav-link")];
document.querySelector(".sc-filter").addEventListener("input", (event) => {
	const words = event.target.value.trim().toLowerCase().split(/\\s+/).filter(Boolean);
	let any = false;
	for (const section of sections) {
		const title = section.querySelector("h2").textContent.toLowerCase();
		const whole = words.every((word) => title.includes(word));
		let shown = 0;
		for (const specimen of section.querySelectorAll(".sc-specimen")) {
			const hit = whole || words.every((word) => specimen.dataset.words.includes(word));
			specimen.hidden = !hit;
			if (hit) shown++;
		}
		section.hidden = shown === 0;
		document.querySelector('.sc-nav-link[data-section="' + section.id + '"]').hidden = shown === 0;
		any ||= shown > 0;
	}
	for (const group of document.querySelectorAll(".sc-nav-group"))
		group.hidden = !group.querySelector(".sc-nav-link:not([hidden])");
	document.querySelector(".sc-nav-empty").hidden = any;
});

// The scrollspy: marks the link of the section at the top of the view.
const spy = new IntersectionObserver(
	(entries) => {
		for (const entry of entries) {
			if (!entry.isIntersecting) continue;
			for (const link of links) link.setAttribute("aria-current", String(link.dataset.section === entry.target.id));
		}
	},
	{ rootMargin: "-64px 0px -70% 0px" },
);
for (const section of sections) spy.observe(section);
`;

/** The showcase page. `css` and `client` are the URLs Vite serves the Kit's stylesheet and client script at. */
export const showcase = (urls: {
	readonly css: ReadonlyArray<string>;
	readonly client: string;
}): Html => {
	const all = categories(Date.now());
	return html`<!doctype html>
		<html lang="en">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>The Kit</title>
				${Ui.themeHead()} ${urls.css.map((href) => html`<link rel="stylesheet" href="${href}" />`)}
				<style>
					${raw(STYLE + EDITOR_STYLE)}
				</style>
				<script type="module">
					import { applyScheme, defineUi, toast } from ${raw(JSON.stringify(urls.client))};
					defineUi();
					${raw(SCRIPT + EDITOR_SCRIPT)}
				</script>
			</head>
			<body>
				<div class="sc">
					<header class="sc-top">
						<div class="sc-brand">
							<a href="${SPACE_PATH}">Space</a> <span aria-hidden="true">/</span>
							<strong>Kit</strong>
							<span>Every component, in your theme</span>
						</div>
						<div class="ui-row">${themeEditorButton()} ${Ui.themeToggle({})}</div>
					</header>
					${navHtml(all)}
					<main class="sc-main">
						${all.flatMap((category) =>
							category.sections.map((section) => sectionHtml(category.title, section)),
						)}
					</main>
					${themeEditor()}
				</div>
				${Ui.toaster({})}
			</body>
		</html>`;
};
