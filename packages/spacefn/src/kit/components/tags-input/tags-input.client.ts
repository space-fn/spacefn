/**
 * A tags input on a Datastar page: Enter or a comma adds what's typed,
 * Backspace in the empty field takes the last tag back and a tag's × takes
 * it out. Each change fires `input` and `change` on the group, whose hidden
 * fields a form sends. A Page keeps the tags in its Model instead.
 */
import { ICON_SPRITE } from "../../core/node.ts";
import { addTags } from "./tags.ts";

const SVG = "http://www.w3.org/2000/svg";

const fieldIn = (target: EventTarget | null) => {
	if (!(target instanceof HTMLInputElement) || !target.classList.contains("ui-tags-input")) return;
	const group = target.closest<HTMLElement>(".ui-tags");
	return group ? { input: target, group } : undefined;
};

const valuesOf = (group: Element) =>
	[...group.querySelectorAll<HTMLElement>(":scope > .ui-tag")].map(
		(tag) => tag.dataset.value ?? "",
	);

const changed = (group: Element) => {
	group.dispatchEvent(new Event("input", { bubbles: true }));
	group.dispatchEvent(new Event("change", { bubbles: true }));
};

const tag = (group: HTMLElement, value: string) => {
	const root = document.createElement("span");
	root.className = "ui-tag";
	root.dataset.value = value;
	const label = document.createElement("span");
	label.className = "ui-tag-label";
	label.textContent = value;
	const remove = document.createElement("button");
	remove.type = "button";
	remove.className = "ui-tag-remove";
	remove.setAttribute("aria-label", `Remove ${value}`);
	const icon = document.createElementNS(SVG, "svg");
	icon.setAttribute("class", "ui-icon");
	icon.setAttribute("aria-hidden", "true");
	const use = document.createElementNS(SVG, "use");
	use.setAttribute("href", `${ICON_SPRITE}#x`);
	icon.appendChild(use);
	remove.appendChild(icon);
	root.appendChild(label);
	root.appendChild(remove);
	if (group.dataset.name !== undefined) {
		const hidden = document.createElement("input");
		hidden.type = "hidden";
		hidden.name = group.dataset.name;
		hidden.value = value;
		root.appendChild(hidden);
	}
	return root;
};

const only = (group: HTMLElement, input: HTMLInputElement) =>
	group.hasAttribute("data-only")
		? [...(input.list?.options ?? [])].map((o) => o.value)
		: undefined;

/** Adds what's typed as tags; text that isn't taken stays in the field. */
const commit = (group: HTMLElement, input: HTMLInputElement, text: string) => {
	const before = valuesOf(group);
	const after = addTags(before, text, only(group, input));
	const added = after.slice(before.length);
	if (added.length === 0) return false;
	for (const value of added) input.insertAdjacentElement("beforebegin", tag(group, value));
	input.value = "";
	changed(group);
	return true;
};

export const onTagsKey = (event: KeyboardEvent): void => {
	const field = fieldIn(event.target);
	if (!field || event.isComposing) return;
	const { input, group } = field;
	if (event.key === "Enter" || event.key === ",") {
		// Enter in an empty field still submits the form.
		if (event.key === "," || input.value.trim()) event.preventDefault();
		commit(group, input, input.value);
	} else if (event.key === "Backspace" && input.value === "" && input.selectionStart === 0) {
		const last = group.querySelector(":scope > .ui-tag:last-of-type");
		if (!last) return;
		event.preventDefault();
		last.remove();
		changed(group);
	}
};

/** A pasted list, or a suggestion picked from the list, is added at once. */
export const onTagsInput = (event: Event): void => {
	const field = fieldIn(event.target);
	if (!field) return;
	const { input, group } = field;
	const picked =
		!(event instanceof InputEvent) || event.inputType === "insertReplacementText"
			? [...(input.list?.options ?? [])].some((o) => o.value === input.value)
			: false;
	if (picked) commit(group, input, input.value);
	else if (input.value.includes(",")) {
		const cut = input.value.lastIndexOf(",");
		const rest = input.value.slice(cut + 1);
		commit(group, input, input.value.slice(0, cut));
		input.value = rest;
	}
};

export const onTagsClick = (event: MouseEvent): void => {
	const remove = (event.target as Element | null)?.closest?.(".ui-tags > .ui-tag > .ui-tag-remove");
	const group = remove?.closest<HTMLElement>(".ui-tags");
	if (!remove || !group || group.hasAttribute("data-disabled")) return;
	remove.parentElement?.remove();
	group.querySelector<HTMLInputElement>(".ui-tags-input")?.focus();
	changed(group);
};

/** A press on the group's empty space puts the caret in its field, on a Page too. */
export const onTagsPointerDown = (event: PointerEvent): void => {
	const group = event.target;
	if (!(group instanceof HTMLElement) || !group.classList.contains("ui-tags")) return;
	const input = group.querySelector<HTMLInputElement>(".ui-tags-input");
	if (!input || input.disabled) return;
	event.preventDefault();
	input.focus();
};
