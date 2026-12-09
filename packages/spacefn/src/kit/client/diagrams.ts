// oxlint-disable-next-line typescript/triple-slash-reference -- an ambient module type is a script, which no import can load
/// <reference path="./diagram-css.d.ts" />
/**
 * Draws the diagrams of Markdown a page shows (a `.md` import's `mermaid` blocks) with
 * spacefn-diagram, loaded the first time a page has one, so pages without pay nothing.
 * Until it loads, or if it fails, the source shows. Markup morphed or navigated in later
 * is drawn too.
 */
const SOURCE = ".diagram-figure pre.diagram-source";

let runner: Promise<(elements: Iterable<Element>) => void> | undefined;

const draw = () => {
	if (!document.querySelector(SOURCE)) return;
	runner ??= Promise.all([import("spacefn-diagram/dom"), import("spacefn-diagram/dom.css")]).then(
		([dom]) => dom.run,
	);
	// Looked up again once loaded: a draw before it already replaced its sources.
	runner.then((run) => run(document.querySelectorAll(SOURCE))).catch(() => {});
};

const holdsSource = (node: Node) =>
	node instanceof Element && (node.matches(SOURCE) || node.querySelector(SOURCE) !== null);

export const drawDiagrams = (): void => {
	draw();
	new MutationObserver((records) => {
		if (records.some((record) => Array.from(record.addedNodes).some(holdsSource))) draw();
	}).observe(document.documentElement, { childList: true, subtree: true });
};
