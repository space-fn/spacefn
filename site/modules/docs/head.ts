// The SEO markup in each page's <head>. The pages are prerendered before the site's URL is known,
// so it is written as ORIGIN and filled in when a page is served.
import { escapeHtml } from "spacefn";

export const ORIGIN = "%SITE_URL%";

export const NAME = "spacefn";

export const head = ({
	path,
	description,
}: {
	readonly path: string;
	readonly description: string;
}) => {
	const url = `${ORIGIN}${path === "/" ? "" : path}`;
	const text = escapeHtml(description);
	return [
		`<meta name="description" content="${text}">`,
		`<link rel="canonical" href="${url}">`,
		`<meta property="og:type" content="website">`,
		`<meta property="og:site_name" content="${NAME}">`,
		`<meta property="og:url" content="${url}">`,
		`<meta property="og:description" content="${text}">`,
		`<meta property="og:image" content="${ORIGIN}/og.png">`,
		`<meta name="twitter:card" content="summary">`,
		`<link rel="apple-touch-icon" href="/apple-touch-icon.png">`,
	].join("");
};
