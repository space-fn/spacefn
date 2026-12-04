// The head every page starts from: a page adds its own title with `head: () => [Head.title("...")]`.
import { Head } from "effect/ui";
import { HtmlHead } from "effect/ui/html";

export default [
	HtmlHead.lang("en"),
	Head.title("spacefn"),
	Head.titleTemplate((title) => (title === "spacefn" ? title : `${title} · spacefn`)),
	HtmlHead.link({ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }),
];
