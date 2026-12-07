/**
 * Opens context menu `id` at the pointer, kept inside the viewport, and keeps
 * the browser's own menu shut.
 */
export const openContextMenu = (event: MouseEvent, id: string): void => {
	const menu = document.getElementById(id);
	if (!menu) return;
	event.preventDefault();
	menu.style.setProperty("--x", `${event.clientX}px`);
	menu.style.setProperty("--y", `${event.clientY}px`);
	if (!menu.matches(":popover-open")) menu.showPopover();
	const { width, height } = menu.getBoundingClientRect();
	const x = Math.max(0, Math.min(event.clientX, innerWidth - width));
	const y = Math.max(0, Math.min(event.clientY, innerHeight - height));
	menu.style.setProperty("--x", `${x}px`);
	menu.style.setProperty("--y", `${y}px`);
};

/** A right-click in an area carrying `contextMenuFor(id)` opens its menu. */
export const onContextMenu = (event: MouseEvent): void => {
	const area = (event.target as Element).closest<HTMLElement>("[data-context-menu]");
	const id = area?.dataset.contextMenu;
	if (id) openContextMenu(event, id);
};
