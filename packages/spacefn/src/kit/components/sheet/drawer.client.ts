/** How far down, as a share of its height, or how fast (px/ms) a release closes the drawer. */
const CLOSE_SHARE = 0.3;
const CLOSE_SPEED = 0.5;

/**
 * A drag down from an open drawer's handle or header follows the pointer; let go
 * past a third of its height, or with a flick, and it closes, else it springs back.
 */
export const onDrawerPointerDown = (event: PointerEvent): void => {
	const target = event.target as Element;
	const drawer = target.closest<HTMLDialogElement>(".ui-drawer[open]");
	if (!drawer || event.button !== 0) return;
	if (target !== drawer && !target.closest(".ui-drawer-handle, .ui-dialog-header")) return;
	if (target.closest("button, a, input, select, textarea")) return;

	const startY = event.clientY;
	let lastY = startY;
	let lastAt = event.timeStamp;
	let speed = 0;
	drawer.setPointerCapture(event.pointerId);
	drawer.style.transition = "none";

	const move = (e: PointerEvent) => {
		speed = (e.clientY - lastY) / Math.max(1, e.timeStamp - lastAt);
		lastY = e.clientY;
		lastAt = e.timeStamp;
		drawer.style.transform = `translateY(${Math.max(0, e.clientY - startY)}px)`;
	};
	const end = () => {
		drawer.removeEventListener("pointermove", move);
		drawer.removeEventListener("pointerup", end);
		drawer.removeEventListener("pointercancel", end);
		const dragged = Math.max(0, lastY - startY);
		// Back to the stylesheet's transition, which runs from where the drag left it.
		drawer.style.transition = "";
		drawer.style.transform = "";
		if (dragged > drawer.offsetHeight * CLOSE_SHARE || (dragged > 0 && speed > CLOSE_SPEED))
			drawer.close();
	};
	drawer.addEventListener("pointermove", move);
	drawer.addEventListener("pointerup", end);
	drawer.addEventListener("pointercancel", end);
};
