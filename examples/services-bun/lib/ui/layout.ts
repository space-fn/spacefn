import { assets } from "spacefn/assets";
import { html, type HtmlValue } from "spacefn/html";

export const layout = (body: HtmlValue) =>
	html`<!doctype html>
		<html>
			<head>
				${assets("style", "main")}
			</head>
			<body>
				${body}
			</body>
		</html>`;
