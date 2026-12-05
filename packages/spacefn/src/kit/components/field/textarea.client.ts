/**
 * A `.ui-textarea[data-auto-grow]` grows and shrinks with its text. CSS does it where the browser has
 * `field-sizing`; elsewhere this sizes it on each input and as one arrives.
 */
const grow = (area: HTMLTextAreaElement) => {
	area.style.blockSize = "auto";
	area.style.blockSize = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
};

export const growTextareas = (): void => {
	if (CSS.supports("field-sizing", "content")) return;
	const sizeAll = (root: ParentNode) => {
		for (const area of root.querySelectorAll<HTMLTextAreaElement>(
			"textarea.ui-textarea[data-auto-grow]",
		))
			grow(area);
	};
	document.addEventListener("input", (event) => {
		if (
			event.target instanceof HTMLTextAreaElement &&
			event.target.matches(".ui-textarea[data-auto-grow]")
		)
			grow(event.target);
	});
	sizeAll(document);
	new MutationObserver((changes) => {
		for (const change of changes)
			for (const node of change.addedNodes) if (node instanceof Element) sizeAll(node);
	}).observe(document.documentElement, { childList: true, subtree: true });
};
