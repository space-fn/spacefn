// The admin App's pages are plain HTML from Endpoints: a back office needs no client code.
import { html, type HtmlValue } from "spacefn";

export const layout = (title: string, body: HtmlValue) =>
	html`<!doctype html>
		<html lang="en">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>${title} · Mini SaaS admin</title>
				<style>
					body {
						font:
							15px/1.5 system-ui,
							sans-serif;
						max-width: 60rem;
						margin: 2rem auto;
						padding: 0 1rem;
						color: #18181b;
					}
					table {
						border-collapse: collapse;
						width: 100%;
					}
					th,
					td {
						text-align: left;
						padding: 0.5rem;
						border-bottom: 1px solid #e4e4e7;
					}
					.stack {
						display: grid;
						gap: 0.75rem;
						max-width: 24rem;
					}
					form.inline {
						display: inline;
					}
					[role="alert"] {
						color: #b91c1c;
					}
				</style>
			</head>
			<body>
				<h1>${title}</h1>
				${body}
			</body>
		</html>`;
