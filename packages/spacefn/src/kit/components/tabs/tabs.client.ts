import { inlineKey } from "../../core/keys.client.ts";

const tabsOf = (tab: Element) =>
	[...(tab.closest(".ui-tabs-list")?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])].filter(
		(t) => !t.hasAttribute("disabled"),
	);

const select = (tab: HTMLElement) => {
	for (const other of tabsOf(tab)) {
		const on = other === tab;
		other.setAttribute("aria-selected", String(on));
		other.tabIndex = on ? 0 : -1;
		const panel = document.getElementById(other.getAttribute("aria-controls") ?? "");
		if (panel) panel.hidden = !on;
	}
};

/** A click on a tab selects it. */
export const onTabClick = (event: Event): boolean => {
	const tab = (event.target as Element).closest<HTMLElement>('.ui-tabs-list [role="tab"]');
	if (!tab || tab.hasAttribute("disabled")) return false;
	select(tab);
	return true;
};

const KEYS: Record<string, (index: number, count: number) => number> = {
	ArrowRight: (i, n) => (i + 1) % n,
	ArrowLeft: (i, n) => (i - 1 + n) % n,
	Home: () => 0,
	End: (_, n) => n - 1,
};

/** The arrow keys, Home and End move between tabs and select them. */
export const onTabKey = (event: KeyboardEvent): boolean => {
	const tab = (event.target as Element).closest<HTMLElement>('.ui-tabs-list [role="tab"]');
	const move = KEYS[inlineKey(event)];
	if (!tab || !move) return false;
	const all = tabsOf(tab);
	const next = all[move(all.indexOf(tab), all.length)];
	if (!next) return false;
	event.preventDefault();
	next.focus();
	select(next);
	return true;
};
