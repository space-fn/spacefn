// What every dashboard page's <head> starts with.
import { Head } from "effect/ui";
import { HtmlHead } from "effect/ui/html";

export default [
	HtmlHead.lang("en"),
	Head.titleTemplate((title) => `${title} · Observe`),
	HtmlHead.meta({ name: "color-scheme", content: "light dark" }),
];
