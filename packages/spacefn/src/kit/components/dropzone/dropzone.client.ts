/**
 * A dropzone's behaviour. `onDropzoneDrag` marks the zone while files are
 * dragged over it, on a Page too. `onDropzoneDrop`, for a Datastar page,
 * puts the dropped files the zone takes in its input and fires `input` and
 * `change`, as the picker does; a Page's builder handles the drop itself.
 */
import { takenFiles } from "./accepts.ts";

const zoneOf = (event: Event) => {
	const zone = (event.target as Element | null)?.closest?.<HTMLElement>(".ui-dropzone");
	return zone && !zone.hasAttribute("data-disabled") ? zone : undefined;
};

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/** How many of a zone's elements the drag is in: `dragleave` fires on each. */
const depth = new WeakMap<Element, number>();

export const onDropzoneDrag = (event: DragEvent): void => {
	const zone = zoneOf(event);
	if (!zone) return;
	if (event.type === "dragenter" && hasFiles(event)) {
		depth.set(zone, (depth.get(zone) ?? 0) + 1);
		zone.toggleAttribute("data-drag-over", true);
	} else if (event.type === "dragleave") {
		const left = (depth.get(zone) ?? 1) - 1;
		depth.set(zone, left);
		if (left <= 0) zone.removeAttribute("data-drag-over");
	} else if (event.type === "drop") {
		depth.delete(zone);
		zone.removeAttribute("data-drag-over");
	}
};

export const onDropzoneDragOver = (event: DragEvent): void => {
	if (!zoneOf(event) || !hasFiles(event)) return;
	// Without this the browser doesn't fire `drop`, and opens the file.
	event.preventDefault();
	if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
};

export const onDropzoneDrop = (event: DragEvent): void => {
	const zone = zoneOf(event);
	const input = zone?.querySelector<HTMLInputElement>(".ui-dropzone-input");
	if (!input || !event.dataTransfer || !hasFiles(event)) return;
	event.preventDefault();
	const files = takenFiles([...event.dataTransfer.files], input.accept, input.multiple);
	if (files.length === 0) return;
	const list = new DataTransfer();
	for (const file of files) list.items.add(file);
	input.files = list.files;
	input.dispatchEvent(new Event("input", { bubbles: true }));
	input.dispatchEvent(new Event("change", { bubbles: true }));
};
