/**
 * A click on a `.ui-toggle` flips `aria-pressed`; in a `"single"` toggle group,
 * pressing one lets go of the others.
 */
export const onToggleClick = (event: Event): boolean => {
	const toggle = (event.target as Element).closest<HTMLElement>(".ui-toggle");
	if (!toggle || toggle.hasAttribute("disabled")) return false;
	const pressed = toggle.getAttribute("aria-pressed") !== "true";
	toggle.setAttribute("aria-pressed", String(pressed));
	const group = toggle.closest('.ui-toggle-group[data-type="single"]');
	if (pressed && group)
		for (const other of group.querySelectorAll(".ui-toggle"))
			if (other !== toggle) other.setAttribute("aria-pressed", "false");
	return true;
};
