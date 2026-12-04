// What every page's <head> starts with. A page adds its own, like its title.
import { Head } from "effect/ui";
import { HtmlHead } from "effect/ui/html";

export default [
	HtmlHead.lang("en"),
	Head.title("Team"),
	HtmlHead.link({ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }),
	HtmlHead.bodyClass("font-display bg-gray-50 text-gray-900 dark:bg-gray-950 dark:text-gray-100"),
];
