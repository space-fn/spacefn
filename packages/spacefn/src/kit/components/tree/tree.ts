import { el, iconNode, type Node } from "../../core/node.ts";

export interface TreeItem {
	readonly label: string;
	readonly href?: string;
	readonly icon?: string;
	readonly current?: boolean;
	readonly open?: boolean;
	readonly children?: ReadonlyArray<TreeItem>;
}

const leaf = (item: TreeItem): Node =>
	el(
		item.href !== undefined ? "a" : "span",
		{ class: "ui-tree-label", href: item.href, "aria-current": item.current ? "page" : undefined },
		iconNode(item.icon ?? "file"),
		item.label,
	);

const branch = (item: TreeItem): Node =>
	el(
		"li",
		{ class: "ui-tree-item" },
		item.children === undefined
			? leaf(item)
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
					el("ul", { class: "ui-tree-group" }, item.children.map(branch)),
				),
	);

/** A nested list, such as files in folders, each branch a native `<details>`. */
export const treeNode = (o: {
	readonly items: ReadonlyArray<TreeItem>;
	readonly label?: string;
}): Node => el("ul", { class: "ui-tree", "aria-label": o.label }, o.items.map(branch));
