/**
 * `spacefn-diagram/dom`: draws diagrams in a page, for a bundler to load. The docs reader
 * loads `browser.js` instead, which runs this as `window.spacefnDiagram.run`. Load
 * `spacefn-diagram/dom.css` with it to colour the drawings.
 */
import { Cause, Effect, Exit } from "effect";

import type { DiagramError } from "./errors.ts";
import { render, TextMeasure } from "./index.ts";
import { escape } from "./svg.ts";

const describe = (error: DiagramError) =>
	error._tag === "ParseError"
		? `Line ${error.line}, column ${error.column}: ${error.message}`
		: `Line ${error.line}: ${error.message}`;

/**
 * Wires a figure's Source toggle, if it has one: it swaps the drawing for the highlighted
 * source (`.diagram-code`) and back.
 */
const wireToggle = (figure: Element | null) => {
	const toggle = figure?.querySelector<HTMLButtonElement>(".diagram-toggle");
	const code = figure?.querySelector<HTMLElement>(".diagram-code");
	if (!figure || !toggle || !code || toggle.dataset.wired) return;
	toggle.dataset.wired = "";
	toggle.addEventListener("click", () => {
		const showing = Boolean(code.hidden);
		code.hidden = !showing;
		figure.classList.toggle("diagram-showing-source", showing);
		toggle.textContent = showing ? "Diagram" : "Source";
		toggle.setAttribute("aria-pressed", String(showing));
	});
};

/**
 * Replaces each element's text (a diagram's source) with its drawing, or with the error
 * naming the line, and wires its figure's Source toggle.
 */
export const run = (elements: Iterable<Element>): void => {
	for (const node of elements) {
		wireToggle(node.parentElement);
		const source = node.textContent ?? "";
		// The drawing replaces the element, so its text takes the parent's font, not a <pre>'s.
		const family = getComputedStyle(node.parentElement ?? node).fontFamily || "sans-serif";
		const program = render(source).pipe(
			Effect.match({
				onSuccess: (svg) => `<div class="diagram-frame">${svg}</div>`,
				onFailure: (e) => `<pre class="diagram-error">${escape(describe(e))}</pre>`,
			}),
			Effect.provide(TextMeasure.canvas(family)),
		);
		// A bug in a drawer fails this diagram only, never the page's other diagrams.
		const exit = Effect.runSyncExit(program);
		const html = Exit.isSuccess(exit)
			? exit.value
			: `<pre class="diagram-error">${escape(`Couldn't draw this diagram: ${String(Cause.squash(exit.cause))}`)}</pre>`;
		const host = document.createElement("div");
		host.className = "diagram-host";
		host.innerHTML = html;
		node.replaceWith(host);
	}
};
