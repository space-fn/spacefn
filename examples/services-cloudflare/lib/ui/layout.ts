import { assets } from "spacefn/assets";
import { html, type HtmlValue } from "spacefn/html";

export const layout = (body: HtmlValue) =>
	html`<html>
		<head>
			${assets("main")}
		</head>
		<body>
			${body}
		</body>
	</html>`;
