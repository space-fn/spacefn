// What every web page's <head> starts with. A page adds its own, like its title.
import { Head } from "effect/ui";
import { HtmlHead } from "effect/ui/html";

export default [
	HtmlHead.lang("en"),
	Head.title("Mini SaaS"),
	HtmlHead.link({ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }),
];
