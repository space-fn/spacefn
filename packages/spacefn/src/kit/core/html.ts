/**
 * Draws a {@link Node} as `html` markup, for `spacefn/kit/html`. Every helper
 * there is `(props, children)`: `props` holds the component's options and any
 * extra attributes, such as Datastar's `"data-on:click"`. Extra classes are
 * added after the Kit's, and other attributes win over the Kit's.
 */
import { escapeHtml, html, raw, type Html, type HtmlValue } from "../../html.ts";
import {
	attrEntries,
	isSlot,
	VOID_TAGS,
	type Attrs,
	type AttrValue,
	type Child,
	type Node,
} from "./node.ts";

/** A helper's props: its options plus extra attributes. */
export type Props<O> = O & { readonly [attribute: string]: AttrValue | O[keyof O] };

/** Names an attribute may have. Datastar's use `:`, `.` and `__`. */
const NAME = /^[a-zA-Z_:@][a-zA-Z0-9_:.@-]*$/;

const attribute = ([name, value]: readonly [string, string]) => {
	if (!NAME.test(name)) throw new Error(`spacefn/kit/html: not an attribute name: ${name}`);
	return value === "" ? ` ${name}` : ` ${name}="${escapeHtml(value)}"`;
};

const open = (node: Node, extra: Attrs) => {
	const { class: given, ...rest } = extra;
	const merged: Record<string, unknown> = { ...node.attrs, ...rest };
	const classes = [node.attrs.class, given].filter((name) => typeof name === "string" && name);
	if (classes.length > 0) merged.class = classes.join(" ");
	else delete merged.class;
	// `class` first, as Effect UI writes it.
	const { class: className, ...others } = merged as Attrs;
	return attrEntries({ class: className, ...others })
		.map(attribute)
		.join("");
};

const child = (input: Child): HtmlValue =>
	typeof input === "string"
		? input
		: isSlot(input)
			? (input.slot as HtmlValue)
			: render(input, {}, undefined);

/** The node as markup, with extra attributes on its root and `children` after its own. */
export const render = (node: Node, extra: Attrs = {}, children?: HtmlValue): Html => {
	const start = raw(`<${node.tag}${open(node, extra)}>`);
	if (VOID_TAGS.has(node.tag)) return start;
	return html`${start}${node.children.map(child)}${children}${raw(`</${node.tag}>`)}`;
};

/**
 * Splits a helper's props into its options and the extra attributes, by the
 * option names it lists.
 */
export const split = <O extends object>(
	props: Props<O> | undefined,
	keys: ReadonlyArray<keyof O & string>,
): { readonly options: O; readonly extra: Attrs } => {
	const options: Record<string, unknown> = {};
	const extra: Record<string, unknown> = {};
	for (const [name, value] of Object.entries(props ?? {}))
		((keys as ReadonlyArray<string>).includes(name) ? options : extra)[name] = value;
	return { options: options as O, extra: extra as Attrs };
};

/** A `(props, children)` helper from a component's node and its option names. */
export const helper =
	<P extends object | undefined>(
		node: (options: P) => Node,
		keys: ReadonlyArray<keyof Exclude<P, undefined> & string>,
	) =>
	(props?: Props<Partial<Exclude<P, undefined>>>, ...children: ReadonlyArray<HtmlValue>): Html => {
		const { options, extra } = split<Exclude<P, undefined>>(
			props as Props<Exclude<P, undefined>>,
			keys,
		);
		return render(node(options as unknown as P), extra, children);
	};
