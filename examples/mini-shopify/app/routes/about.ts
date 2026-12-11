// The page at /about: Markdown imported from about.md, rendered when building. The Kit's
// `prose` styles it, and app/assets/main.ts runs the Kit's client, which draws its diagram.
import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { assets } from "spacefn/assets";
import { html, raw } from "spacefn/html";

import about from "./about.md";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.succeed(
		html`<!doctype html>
			<html lang="en">
				<head>
					<meta charset="utf-8" />
					<meta name="viewport" content="width=device-width, initial-scale=1" />
					<title>${about.title ?? "About"}</title>
					${assets("site", "main")}
				</head>
				<body>
					<main class="prose about">${raw(about.html)}</main>
				</body>
			</html>`,
	),
);
