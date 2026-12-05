/** Enter in a composer sends its form; Shift+Enter, or Enter while composing, writes a new line. */
export const onComposerKey = (event: KeyboardEvent): void => {
	const area = event.target;
	if (
		event.key !== "Enter" ||
		event.shiftKey ||
		event.isComposing ||
		!(area instanceof HTMLTextAreaElement) ||
		!area.matches(".ui-composer-input")
	)
		return;
	event.preventDefault();
	if (area.value.trim() !== "") area.form?.requestSubmit();
};
