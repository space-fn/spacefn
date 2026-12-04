/** A click on a `.ui-toggle` flips `aria-pressed`. */
export const onToggleClick = (event: Event): boolean => {
	const toggle = (event.target as Element).closest<HTMLElement>(".ui-toggle");
	if (!toggle || toggle.hasAttribute("disabled")) return false;
	toggle.setAttribute("aria-pressed", String(toggle.getAttribute("aria-pressed") !== "true"));
	return true;
};
