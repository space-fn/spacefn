import { el, iconNode, type Child, type Node } from "../../core/node.ts";

export interface TreeItem {
	/** Sent back in a move as `id` and `parent`, so keep it stable: a row's id. Its `href` or label by default. */
	readonly id?: string;
	readonly label: string;
	readonly href?: string;
	readonly icon?: string;
	readonly current?: boolean;
	readonly open?: boolean;
	readonly children?: ReadonlyArray<TreeItem>;
}

export interface TreeOptions {
	readonly items: ReadonlyArray<TreeItem>;
	readonly label?: string;
	/** Lets items be dragged, or moved with Space and the arrow keys, before, after or into another. */
	readonly move?: boolean;
}

/** Where an item was dropped: under `parent` (null at the top level), at `index` among its children. */
export interface TreeMove {
	readonly id: string;
	readonly parent: string | null;
	readonly index: number;
}

const idOf = (item: TreeItem) => item.id ?? item.href ?? item.label;

const leaf = (item: TreeItem, move: boolean): Node =>
	el(
		item.href !== undefined ? "a" : "span",
		{
			class: "ui-tree-label",
			href: item.href,
			"aria-current": item.current ? "page" : undefined,
			// A movable item's label takes the keys that pick it up.
			tabindex: move && item.href === undefined ? "0" : undefined,
		},
		iconNode(item.icon ?? "file"),
		item.label,
	);

const branch =
	(move: boolean) =>
	(item: TreeItem): Node =>
		el(
			"li",
			{ class: "ui-tree-item", "data-id": move ? idOf(item) : undefined },
			item.children === undefined
				? leaf(item, move)
				: el(
						"details",
						{ open: item.open },
						el(
							"summary",
							{ class: "ui-tree-label" },
							iconNode("chevron-right", { class: "ui-tree-chevron" }),
							iconNode(item.icon ?? "folder"),
							item.label,
						),
						el("ul", { class: "ui-tree-group" }, item.children.map(branch(move))),
					),
		);

/** The hidden input a Page's builder listens on, which the browser script fills with the move as JSON. */
export const treeValueNode = (): Node => el("input", { type: "hidden", class: "ui-tree-value" });

/**
 * A nested list, such as files in folders, each branch a native `<details>`.
 * With `move`, an item is dragged before, after or into another, or moved with
 * the keys: Space picks the focused item up, Up and Down step through the
 * places it can go, Space drops it and Escape cancels. The browser script sends
 * `move` from the tree with a `TreeMove`, and `input` and `change` from its
 * hidden input, which then holds that as JSON. The tree stays as it was: what
 * listens moves the item. `value` is the hidden input a Page's builder draws,
 * to hear `change` on.
 */
export const treeNode = (o: TreeOptions, value?: Child): Node => {
	const move = o.move === true || value !== undefined;
	const list = el("ul", { class: "ui-tree", "aria-label": o.label }, o.items.map(branch(move)));
	if (!move) return list;
	return el(
		"div",
		{ class: "ui-tree-mover", "data-tree-move": "", "data-controlled": value ? "" : undefined },
		list,
		value ?? treeValueNode(),
		el("div", { class: "ui-sr-only ui-tree-status", role: "status", "aria-live": "assertive" }),
	);
};
