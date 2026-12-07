/**
 * A component's markup, written once and drawn by both renderers: the Effect UI
 * builders of `spacefn/ui/kit` and the `html` helpers of `spacefn/ui/html`
 * (ADR 0014). This file imports nothing, so the browser scripts can use it too.
 */

/** An attribute's value: `true` writes the name alone; `false`, `null` and `undefined` leave it out. */
export type AttrValue = string | number | boolean | null | undefined;

/** Attributes, such as `{ class: "ui-badge", "data-variant": "outline" }`. */
export type Attrs = Readonly<Record<string, AttrValue>>;

/** One element: its tag, attributes and the children the component draws itself. */
export interface Node {
	readonly tag: string;
	readonly attrs: Attrs;
	readonly children: ReadonlyArray<Child>;
}

/**
 * Content a renderer passes through untouched: an Effect UI child in
 * `spacefn/ui/kit`, an `HtmlValue` in `spacefn/ui/html`. Data-driven
 * components, such as tabs, carry their callers' content in it.
 */
export interface Slot {
	readonly slot: unknown;
}

/** A node, text or a slot. */
export type Child = Node | Slot | string;

/** Wraps a caller's content so a node can carry it. */
export const slot = (content: unknown): Slot => ({ slot: content });

/** Whether a child is a slot. */
export const isSlot = (child: Child): child is Slot => typeof child === "object" && "slot" in child;

/** What `el` takes as children: holes and arrays are flattened away. */
export type ChildInput = Child | false | null | undefined | ReadonlyArray<ChildInput>;

const flatten = (inputs: ReadonlyArray<ChildInput>, out: Child[] = []): Child[] => {
	for (const input of inputs) {
		if (input === false || input === null || input === undefined) continue;
		if (!Array.isArray(input)) out.push(input as Child);
		else flatten(input, out);
	}
	return out;
};

/** A node: `el("span", { class: "ui-badge" }, "New")`. */
export const el = (
	tag: string,
	attrs: Attrs = {},
	...children: ReadonlyArray<ChildInput>
): Node => ({
	tag,
	attrs,
	children: flatten(children),
});

/** Joins class names, leaving out the empty ones: `cx("ui-button", wide && "ui-button-wide")`. */
export const cx = (...names: ReadonlyArray<string | false | null | undefined>): string =>
	names.filter(Boolean).join(" ");

/** The attributes a browser follows as a URL. */
const URL_ATTRS: ReadonlySet<string> = new Set([
	"href",
	"xlink:href",
	"src",
	"action",
	"formaction",
]);

/**
 * Whether a browser would run `url` as script: `javascript:` or `vbscript:`,
 * read as the browser reads a URL (leading spaces and control characters
 * dropped, tabs and line breaks dropped anywhere, any case).
 */
export const isScriptUrl = (url: string): boolean =>
	/^(?:javascript|vbscript):/i.test(
		// oxlint-disable-next-line no-control-regex
		url.replace(/^[\u0000-\u0020]+/, "").replace(/[\t\n\r]/g, ""),
	);

/**
 * The attributes as the markup writes them: `true` becomes `""`, numbers become
 * strings, and `false`, `null`, `undefined` are dropped. A link, source or
 * form action that would run script is written as `#`: a Kit component given a
 * visitor's URL never runs it.
 */
export const attrEntries = (attrs: Attrs): Array<readonly [string, string]> =>
	Object.entries(attrs).flatMap(([name, value]) => {
		if (value === false || value === null || value === undefined) return [];
		const text = value === true ? "" : String(value);
		return [[name, URL_ATTRS.has(name.toLowerCase()) && isScriptUrl(text) ? "#" : text] as const];
	});

/** The elements that take no children. */
export const VOID_TAGS: ReadonlySet<string> = new Set([
	"area",
	"base",
	"br",
	"col",
	"embed",
	"hr",
	"img",
	"input",
	"link",
	"meta",
	"source",
	"track",
	"wbr",
]);

/** Elements drawn in the SVG namespace. */
export const SVG_TAGS: ReadonlySet<string> = new Set([
	"svg",
	"g",
	"path",
	"circle",
	"rect",
	"line",
	"polyline",
	"polygon",
	"ellipse",
	"text",
	"title",
	"use",
	"defs",
	"linearGradient",
	"stop",
]);

/** Where the Vite plugin serves the sprite of the icons in use. */
export const ICON_SPRITE = "/__space/icons.svg";

/** A Lucide icon from the sprite, hidden from screen readers. */
export const iconNode = (name: string, attrs: Attrs = {}): Node =>
	el(
		"svg",
		{
			class: cx("ui-icon", attrs.class as string | undefined),
			"aria-hidden": "true",
			...omitClass(attrs),
		},
		el("use", { href: `${ICON_SPRITE}#${name}` }),
	);

const omitClass = (attrs: Attrs): Attrs => {
	const rest = { ...attrs };
	delete rest.class;
	return rest;
};

/** A `data-variant` or `data-size` value, left off for the default. */
export const variant = (value: string | undefined): string | undefined =>
	value === "default" ? undefined : value;
