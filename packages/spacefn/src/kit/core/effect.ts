/**
 * Draws a {@link Node} with Effect UI's `h` builders, for `spacefn/ui/kit`.
 * The root goes onto a builder the caller picks, such as `h.button`, so the
 * result keeps that builder's type and `.on`, `.attrs` and `.children` keep
 * chaining.
 */
import type { Html } from "effect/ui/html";

import { attrEntries, isSlot, SVG_TAGS, type Child, type Node } from "./node.ts";

/** The view helper of any Page or component. */
export type H<M = any> = Html.H<M>;

interface Builder {
	class(...tokens: ReadonlyArray<string>): Builder;
	attrs(attributes: Record<string, string | undefined>): Builder;
	children?(...inputs: ReadonlyArray<unknown>): Builder;
}

const tagOf = (h: H, tag: string): Builder => {
	const tags = h as unknown as Record<string, Builder | undefined>;
	// `title` has no SVG builder, so it falls back to `h.el`, as other tags do.
	const named = SVG_TAGS.has(tag) ? tags[tag === "text" ? "svgText" : tag] : tags[tag];
	return named ?? (h.el(tag) as unknown as Builder);
};

const child = (h: H, input: Child): unknown =>
	typeof input === "string"
		? input
		: isSlot(input)
			? input.slot
			: apply(h, tagOf(h, input.tag), input);

/** Puts the node's class, attributes and children on `builder`, which draws `node.tag`. */
export const apply = <B>(h: H, builder: B, node: Node): B => {
	let out = builder as unknown as Builder;
	const attributes: Record<string, string> = {};
	for (const [name, value] of attrEntries(node.attrs)) {
		if (name === "class") out = out.class(...value.split(" "));
		else attributes[name] = value;
	}
	if (Object.keys(attributes).length > 0) out = out.attrs(attributes);
	if (node.children.length > 0 && out.children)
		out = out.children(...node.children.map((input) => child(h, input)));
	return out as unknown as B;
};

/** A node drawn on its own tag's builder, for a part with no typed builder of its own. */
export const draw = (h: H, node: Node): unknown => child(h, node);
