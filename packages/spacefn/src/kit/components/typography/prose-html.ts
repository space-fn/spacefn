/**
 * `Ui.prose(h, { html })`: rendered Markdown in a Page. Effect UI's `h` has no raw
 * HTML, so the markup is read into nodes, written by the server and built the same
 * on the client. Diagrams and MathML are each placed whole by a mount that owns its
 * element, since spacefn-diagram replaces what it draws and `h` builds no MathML.
 */
import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";

import type { TrustedHtml } from "../../../html.ts";
import { drawIn } from "../../client/diagrams.ts";
import type { H } from "../../core/effect.ts";
import { slot, type Child } from "../../core/node.ts";
import { parseHtml } from "../../core/parse.ts";

/** Sets its element's markup and draws the diagrams in it, again when the markup changes. */
const PlaceMarkup = Mount.make(
	"PlaceMarkup",
	{ args: { markup: Schema.String } },
	(node: HTMLElement, _args, changes) =>
		Stream.runForEach(changes, ({ markup }) =>
			Effect.promise(() => {
				node.innerHTML = markup;
				return drawIn(node);
			}),
		).pipe(Effect.as(Component.noop)),
);

const classes = (attrs: Readonly<Record<string, string>>) => (attrs.class ?? "").split(/\s+/);

/** The nodes of `html`, with each diagram and formula on a mount. */
export const proseChildren = (h: H, html: TrustedHtml): Child[] =>
	parseHtml(html, (tag, attrs, markup) => {
		const lower = tag.toLowerCase();
		if (lower !== "math" && !classes(attrs).includes("diagram-figure")) return undefined;
		const host = lower === "math" ? h.span : h.div;
		return slot(host.class("prose-markup").onMount(PlaceMarkup({ markup })));
	});
