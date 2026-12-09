// spacefn's docs, from packages/docs/content: rendered by space gen and served at /.
import { Docs } from "spacefn";

export const SiteDocs = Docs.make("site", {
	dir: "../packages/docs/content",
	title: "spacefn",
	logo: "/logo.svg",
	image: "/og.png",
	sitemap: true,
	llms: true,
});
