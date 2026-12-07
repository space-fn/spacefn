const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** A copy button's click: copies its text and shows the tick for two seconds. */
export const onCopyClick = (event: MouseEvent): void => {
	const button = (event.target as Element | null)?.closest?.<HTMLButtonElement>(".ui-copy-button");
	const text = button?.dataset.copy;
	if (!button || text === undefined) return;
	void navigator.clipboard?.writeText(text).then(() => {
		const label = button.dataset.label ?? button.getAttribute("aria-label") ?? "Copy";
		button.dataset.label = label;
		button.setAttribute("data-copied", "");
		button.setAttribute("aria-label", button.dataset.copiedLabel ?? "Copied");
		clearTimeout(timers.get(button));
		timers.set(
			button,
			setTimeout(() => {
				button.removeAttribute("data-copied");
				button.setAttribute("aria-label", label);
			}, 2000),
		);
	});
};
