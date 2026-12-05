/**
 * The buttons inside the Kit's fields: a password's show button, a search's
 * clear button and a number's steppers. Each changes the input as typing
 * would, so a Page's and a Datastar page's listeners see it.
 */

const inputIn = (button: Element) =>
	button.closest(".ui-input-group")?.querySelector<HTMLInputElement>(".ui-input-group-control");

const changed = (input: HTMLInputElement) => {
	input.dispatchEvent(new Event("input", { bubbles: true }));
	input.dispatchEvent(new Event("change", { bubbles: true }));
};

export const onFieldButton = (event: MouseEvent): void => {
	const button = (event.target as Element | null)?.closest?.(
		".ui-password-toggle, .ui-search-clear, .ui-number-step",
	);
	const input = button && inputIn(button);
	if (!button || !input || input.disabled || input.readOnly) return;
	if (button.classList.contains("ui-password-toggle")) {
		const show = input.type === "password";
		input.type = show ? "text" : "password";
		button.setAttribute("aria-pressed", String(show));
		return;
	}
	if (button.classList.contains("ui-search-clear")) {
		input.value = "";
		input.focus();
		changed(input);
		return;
	}
	const before = input.value;
	if (button.getAttribute("data-step") === "up") input.stepUp();
	else input.stepDown();
	if (input.value !== before) changed(input);
};
