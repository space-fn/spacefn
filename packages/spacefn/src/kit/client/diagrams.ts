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

/** Draws the diagram sources under `root`, loading spacefn-diagram the first time. */
export const drawIn = (root: Document | HTMLElement): Promise<void> => {
	if (!root.querySelector(SOURCE)) return Promise.resolve();
	runner ??= Promise.all([import("spacefn-diagram/dom"), import("spacefn-diagram/dom.css")]).then(
		([dom]) => dom.run,
	);
	// Looked up again once loaded: a draw before it already replaced its sources.
	return runner.then((run) => run(root.querySelectorAll(SOURCE))).catch(() => {});
};

const draw = () => void drawIn(document);

const holdsSource = (node: Node) =>
	node instanceof Element && (node.matches(SOURCE) || node.querySelector(SOURCE) !== null);

export const drawDiagrams = (): void => {
	draw();
	new MutationObserver((records) => {
		if (records.some((record) => Array.from(record.addedNodes).some(holdsSource))) draw();
	}).observe(document.documentElement, { childList: true, subtree: true });
};
