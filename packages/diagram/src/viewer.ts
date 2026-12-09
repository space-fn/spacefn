/**
 * A diagram, full screen: drag or scroll to pan, pinch or Ctrl/⌘ + scroll to zoom, like a
 * whiteboard. The buttons and + − 0 zoom too; Esc closes. One dialog serves every diagram
 * of the page, made the first time one opens.
 */
const MIN_SCALE = 0.1;
const MAX_SCALE = 8;

const TOOLS =
	'<div class="diagram-tools" role="toolbar" aria-label="Zoom">' +
	'<button type="button" data-zoom="out" aria-label="Zoom out">−</button>' +
	'<button type="button" data-zoom="fit" class="diagram-scale" aria-label="Fit to screen">100%</button>' +
	'<button type="button" data-zoom="in" aria-label="Zoom in">+</button>' +
	'<button type="button" data-zoom="close" aria-label="Close">✕</button></div>';

const makeViewer = () => {
	const viewer = document.createElement("dialog");
	viewer.className = "diagram-viewer";
	viewer.setAttribute("aria-label", "Diagram");
	viewer.innerHTML = `<div class="diagram-stage"><div class="diagram-canvas"></div></div>${TOOLS}`;
	document.body.appendChild(viewer);
	const stage = viewer.querySelector<HTMLElement>(".diagram-stage")!;
	const canvas = viewer.querySelector<HTMLElement>(".diagram-canvas")!;
	const scaleLabel = viewer.querySelector<HTMLElement>(".diagram-scale")!;
	const view = { x: 0, y: 0, scale: 1, width: 0, height: 0 };

	const place = () => {
		canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
		scaleLabel.textContent = `${Math.round(view.scale * 100)}%`;
	};
	const fit = () => {
		const { clientWidth: w, clientHeight: h } = stage;
		view.scale = Math.min(
			MAX_SCALE,
			Math.max(MIN_SCALE, Math.min(w / view.width, h / view.height) * 0.9),
		);
		view.x = (w - view.width * view.scale) / 2;
		view.y = (h - view.height * view.scale) / 2;
		place();
	};
	// Zooms by `factor`, keeping the point at (px, py) in the stage where it is.
	const zoom = (factor: number, px = stage.clientWidth / 2, py = stage.clientHeight / 2) => {
		const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
		view.x = px - ((px - view.x) * scale) / view.scale;
		view.y = py - ((py - view.y) * scale) / view.scale;
		view.scale = scale;
		place();
	};

	viewer.querySelector(".diagram-tools")!.addEventListener("click", (event) => {
		const action = (event.target as Element).closest("button")?.dataset.zoom;
		if (action === "in") zoom(1.25);
		else if (action === "out") zoom(0.8);
		else if (action === "fit") fit();
		else if (action === "close") viewer.close();
	});
	// On the document, not the dialog: keys still reach it once a click on the stage takes focus
	// away, and Esc closes it in browsers whose own Esc on a dialog needs a fresh user activation.
	document.addEventListener("keydown", (event) => {
		if (!viewer.open) return;
		if (event.key === "Escape") viewer.close();
		else if (event.key === "+" || event.key === "=") zoom(1.25);
		else if (event.key === "-") zoom(0.8);
		else if (event.key === "0") fit();
		else return;
		event.preventDefault();
	});
	viewer.addEventListener("close", () => canvas.replaceChildren());
	stage.addEventListener(
		"wheel",
		(event) => {
			event.preventDefault();
			const rect = stage.getBoundingClientRect();
			if (event.ctrlKey || event.metaKey)
				zoom(Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top);
			else {
				view.x -= event.deltaX;
				view.y -= event.deltaY;
				place();
			}
		},
		{ passive: false },
	);
	// One pointer pans; two pinch.
	const pointers = new Map<number, { x: number; y: number }>();
	stage.addEventListener("pointerdown", (event) => {
		stage.setPointerCapture(event.pointerId);
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
	});
	stage.addEventListener("pointermove", (event) => {
		const last = pointers.get(event.pointerId);
		if (!last) return;
		const next = { x: event.clientX, y: event.clientY };
		if (pointers.size === 1) {
			view.x += next.x - last.x;
			view.y += next.y - last.y;
			place();
		} else if (pointers.size === 2) {
			const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
			const rect = stage.getBoundingClientRect();
			const before = other ? Math.hypot(last.x - other.x, last.y - other.y) : 0;
			if (other && before > 0)
				zoom(
					Math.hypot(next.x - other.x, next.y - other.y) / before,
					(next.x + other.x) / 2 - rect.left,
					(next.y + other.y) / 2 - rect.top,
				);
		}
		pointers.set(event.pointerId, next);
	});
	for (const type of ["pointerup", "pointercancel"] as const)
		stage.addEventListener(type, (event) => pointers.delete(event.pointerId));
	stage.addEventListener("dblclick", (event) => {
		const rect = stage.getBoundingClientRect();
		zoom(2, event.clientX - rect.left, event.clientY - rect.top);
	});

	return (svg: SVGSVGElement) => {
		const box = svg.viewBox.baseVal;
		view.width = box?.width || svg.getBoundingClientRect().width;
		view.height = box?.height || svg.getBoundingClientRect().height;
		const copy = svg.cloneNode(true) as SVGSVGElement;
		copy.removeAttribute("style");
		copy.setAttribute("width", String(view.width));
		copy.setAttribute("height", String(view.height));
		canvas.replaceChildren(copy);
		viewer.showModal();
		fit();
	};
};

let show: ((svg: SVGSVGElement) => void) | undefined;

/** Opens a drawing full screen. */
export const openDiagram = (svg: SVGSVGElement): void => (show ??= makeViewer())(svg);
