import { el, type Node } from "../../core/node.ts";

/** A box that scrolls sideways on a narrow screen, around a table. */
export const tableContainerNode = (): Node => el("div", { class: "ui-table-container" });
/** A table. Its rows go in `tableHeader` and `tableBody`; put it in a `tableContainer`. */
export const tableRootNode = (): Node => el("table", { class: "ui-table" });
export const tableCaptionNode = (): Node => el("caption", { class: "ui-table-caption" });
export const tableHeaderNode = (): Node => el("thead", { class: "ui-table-header" });
export const tableBodyNode = (): Node => el("tbody", { class: "ui-table-body" });
export const tableFooterNode = (): Node => el("tfoot", { class: "ui-table-footer" });
export const tableRowNode = (): Node => el("tr", { class: "ui-table-row" });
export const tableHeadNode = (): Node => el("th", { class: "ui-table-head", scope: "col" });
export const tableCellNode = (): Node => el("td", { class: "ui-table-cell" });
