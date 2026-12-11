/**
 * `spacefn/kit/html`: the Kit as `html` helpers, for Datastar pages and plain
 * markup. Each is `(props, children)`; `props` holds the component's options
 * and any extra attributes. Load `defineUi()` from `spacefn/kit/client` in the
 * browser for the few that need a script (ADR 0014).
 */
import { html, raw, type Html, type HtmlValue } from "../html.ts";
import { accordionNode, collapsibleNode } from "./components/accordion/accordion.ts";
import { alertDescriptionNode, alertNode, alertTitleNode } from "./components/alert/alert.ts";
import { aspectRatioNode } from "./components/aspect-ratio/aspect-ratio.ts";
import { attachmentGroupNode, attachmentNode } from "./components/attachment/attachment.ts";
import { loginNode, signupNode } from "./components/auth/auth.ts";
import { avatarGroupNode, avatarNode } from "./components/avatar/avatar.ts";
import { badgeNode } from "./components/badge/badge.ts";
import { bannerNode } from "./components/banner/banner.ts";
import { breadcrumbNode } from "./components/breadcrumb/breadcrumb.ts";
import { buttonGroupNode, buttonLinkNode, buttonNode } from "./components/button/button.ts";
import {
	calendarNode,
	datePickerNode,
	dateRangePickerNode,
	rangeCalendarNode,
} from "./components/calendar/calendar.ts";
import {
	cardActionNode,
	cardContentNode,
	cardDescriptionNode,
	cardFooterNode,
	cardHeaderNode,
	cardNode,
	cardTitleNode,
} from "./components/card/card.ts";
import { carouselNode } from "./components/carousel/carousel.ts";
import { chartNode } from "./components/chart/chart.ts";
import { pieChartNode } from "./components/chart/pie.ts";
import { radialChartNode } from "./components/chart/radial.ts";
import { bubbleGroupNode, bubbleNode, markerNode, messageNode } from "./components/chat/chat.ts";
import { composerNode } from "./components/chat/composer.ts";
import { messageScrollerNode } from "./components/chat/scroller.ts";
import {
	checkboxGroupNode,
	checkboxNode,
	radioGroupNode,
	switchNode,
} from "./components/checkbox/checkbox.ts";
import { codeBlockNode } from "./components/code-block/code-block.ts";
import { comboboxNode } from "./components/combobox/combobox.ts";
import { commandNode } from "./components/command/command.ts";
import { contextMenuNode } from "./components/context-menu/context-menu.ts";
import { copyButtonNode } from "./components/copy-button/copy-button.ts";
import { dateFieldNode, timePickerNode } from "./components/date-field/date-field.ts";
import { descriptionListNode } from "./components/description-list/description-list.ts";
import { alertDialogNode, dialogFooterNode, dialogNode } from "./components/dialog/dialog.ts";
import { dropzoneNode } from "./components/dropzone/dropzone.ts";
import {
	emptyContentNode,
	emptyDescriptionNode,
	emptyMediaNode,
	emptyNode,
	emptyTitleNode,
} from "./components/empty/empty.ts";
import { errorPageNode } from "./components/error-page/error-page.ts";
import {
	fieldDescriptionNode,
	fieldErrorNode,
	fieldLabelNode,
	fieldLegendNode,
	fieldNode,
	fieldSetNode,
	inputNode,
	labelNode,
	textareaNode,
} from "./components/field/field.ts";
import {
	numberFieldNode,
	numberInputNode,
	passwordInputNode,
	passwordNode,
	searchInputNode,
	searchNode,
	type NumberFieldOptions,
	type PasswordOptions,
	type SearchOptions,
} from "./components/input-group/fields.ts";
import { inputGroupAddonNode, inputGroupNode } from "./components/input-group/input-group.ts";
import {
	itemActionsNode,
	itemContentNode,
	itemDescriptionNode,
	itemGroupNode,
	itemMediaNode,
	itemNode,
	itemTitleNode,
} from "./components/item/item.ts";
import { kbdNode } from "./components/kbd/kbd.ts";
import { clusterNode, stackNode } from "./components/layout/layout.ts";
import {
	dropdownNode,
	menubarNode,
	menuCheckNode,
	menuItemNode,
	menuLabelNode,
	menuSeparatorNode,
	menuShortcutNode,
} from "./components/menu/menu.ts";
import { meterNode } from "./components/meter/meter.ts";
import { navigationMenuNode } from "./components/navigation-menu/navigation-menu.ts";
import { notificationsNode } from "./components/notifications/notifications.ts";
import { otpNode } from "./components/otp/otp.ts";
import { pageHeaderNode } from "./components/page-header/page-header.ts";
import { paginationNode } from "./components/pagination/pagination.ts";
import { hoverCardNode, popoverNode, tooltipNode } from "./components/popover/popover.ts";
import { progressNode } from "./components/progress/progress.ts";
import { qrCodeNode } from "./components/qr-code/qr-code.ts";
import { relativeTimeNode } from "./components/relative-time/relative-time.ts";
import {
	resizableHandleNode,
	resizableNode,
	resizablePanelNode,
} from "./components/resizable/resizable.ts";
import { scrollAreaNode } from "./components/scroll-area/scroll-area.ts";
import { selectNode } from "./components/select/select.ts";
import { separatorNode } from "./components/separator/separator.ts";
import { drawerNode, sheetNode } from "./components/sheet/sheet.ts";
import {
	railNode,
	sidebarContentNode,
	sidebarFooterNode,
	sidebarGroupNode,
	sidebarHeaderNode,
	sidebarLinkNode,
	sidebarMenuNode,
	sidebarNode,
	sidebarTriggerNode,
} from "./components/sidebar/sidebar.ts";
import { skeletonNode } from "./components/skeleton/skeleton.ts";
import { sliderNode } from "./components/slider/slider.ts";
import { kanbanNode } from "./components/sortable/kanban.ts";
import { sortableListNode } from "./components/sortable/sortable.ts";
import { spinnerNode } from "./components/spinner/spinner.ts";
import { splitNode } from "./components/split/split.ts";
import { sparklineNode } from "./components/stat/sparkline.ts";
import { statGroupNode, statNode } from "./components/stat/stat.ts";
import { statusNode } from "./components/status/status.ts";
import { stepperNode } from "./components/stepper/stepper.ts";
import { switcherNode } from "./components/switcher/switcher.ts";
import {
	tableBlockNode,
	tableBodyNode,
	tableBulkNode,
	tableCaptionNode,
	tableCellNode,
	tableColumnsNode,
	tableContainerNode,
	tableFacetNode,
	tableFooterNode,
	tableHeaderNode,
	tableHeadNode,
	tableRootNode,
	tableRowActionsNode,
	tableRowNode,
	tableSelectCellNode,
	tableSelectNode,
	tableToolbarNode,
} from "./components/table/table.ts";
import { pageTabsNode, tabsNode } from "./components/tabs/tabs.ts";
import { tagsInputNode } from "./components/tags-input/tags-input.ts";
import { themeScript, themeToggleNode } from "./components/theme-toggle/theme-toggle.ts";
import { timelineNode } from "./components/timeline/timeline.ts";
import { toasterNode, toastNode } from "./components/toast/toast.ts";
import { toggleGroupNode } from "./components/toggle/toggle-group.ts";
import { toggleNode } from "./components/toggle/toggle.ts";
import { toolbarNode } from "./components/toolbar/toolbar.ts";
import { traceNode } from "./components/trace/trace.ts";
import { treeNode } from "./components/tree/tree.ts";
import { proseNode } from "./components/typography/typography.ts";
import { helper, render, split, type Props } from "./core/html.ts";
import { type Child, iconNode, slot, type Attrs, type Node } from "./core/node.ts";
import type { IconName } from "./icons/names.ts";

export type { Props } from "./core/html.ts";
export { contextMenuFor } from "./components/context-menu/context-menu.ts";
export { closeDialog, openDialog } from "./components/dialog/dialog.ts";
export { openMenu } from "./components/menu/menu.ts";
export { hoverCardFor, openPopover, tooltipFor } from "./components/popover/popover.ts";
export type { IconName } from "./icons/names.ts";

const plain = (node: () => Node) => helper<object>(node, []);

/** A Lucide icon, by its name: only the icons an App uses are served. */
export const icon = (name: IconName, attrs: Attrs = {}): Html => render(iconNode(name, attrs));

/**
 * The inline `<script>` for the `<head>` that applies a pinned scheme before
 * the first paint. Put it before the stylesheet. Under a Content Security
 * Policy that allows scripts by nonce, pass the response's `nonce`.
 */
export const themeHead = (options: { readonly nonce?: string } = {}): Html =>
	html`<script ${options.nonce === undefined ? "" : html`nonce="${options.nonce}"`}>
		${raw(themeScript())};
	</script>`;

export const accordion = helper(accordionNode, ["items", "name", "multiple"]);
export const collapsible = helper(collapsibleNode, ["title", "open"]);
export const alert = helper(alertNode, ["variant"]);
export const alertTitle = plain(alertTitleNode);
export const alertDescription = plain(alertDescriptionNode);
export const avatar = helper(avatarNode, ["src", "alt", "fallback", "size"]);
export const avatarGroup = helper(avatarGroupNode, ["items", "max", "size", "label"]);
export const badge = helper(badgeNode, ["variant"]);
export const breadcrumb = helper(breadcrumbNode, ["items"]);
export const bubble = helper(bubbleNode, ["side", "tone"]);
export const bubbleGroup = helper(bubbleGroupNode, ["side", "label"]);
export const composer = helper(composerNode, [
	"name",
	"id",
	"label",
	"placeholder",
	"maxRows",
	"sendLabel",
	"attach",
	"disabled",
]);
export const marker = helper(markerNode, ["variant", "icon"]);
export const message = helper(messageNode, [
	"author",
	"avatar",
	"at",
	"time",
	"now",
	"locale",
	"side",
	"body",
	"actions",
]);
export const messageScroller = helper(messageScrollerNode, [
	"label",
	"older",
	"olderLabel",
	"loading",
	"id",
]);
export const button = helper(buttonNode, ["variant", "size", "type"]);
export const buttonLink = helper(buttonLinkNode, ["href", "variant", "size"]);
export const buttonGroup = helper(buttonGroupNode, ["orientation"]);
export const card = plain(cardNode);
export const cardHeader = plain(cardHeaderNode);
export const cardTitle = plain(cardTitleNode);
export const cardDescription = plain(cardDescriptionNode);
export const cardAction = plain(cardActionNode);
export const cardContent = plain(cardContentNode);
export const cardFooter = plain(cardFooterNode);
export const carousel = helper(carouselNode, ["label", "items"]);
export const chart = helper(chartNode, [
	"type",
	"label",
	"categories",
	"series",
	"stacked",
	"format",
]);
export const pieChart = helper(pieChartNode, ["label", "slices", "donut", "center", "format"]);
export const radialChart = helper(radialChartNode, [
	"label",
	"items",
	"max",
	"gauge",
	"center",
	"format",
]);
export const checkbox = helper(checkboxNode, ["name", "id", "value", "checked", "required"]);
export const checkboxGroup = helper(
	(o: Parameters<typeof checkboxGroupNode>[0]) => checkboxGroupNode(o),
	["name", "options", "value", "label", "all", "orientation"],
);
export const switchInput = helper(switchNode, ["name", "id", "value", "checked", "required"]);
export const radioGroup = helper(radioGroupNode, ["name", "options", "value", "label", "required"]);
export const codeBlock = helper(codeBlockNode, ["code", "language", "title"]);
export const command = helper(commandNode, ["id", "placeholder", "groups", "empty"]);
export const alertDialog = helper(alertDialogNode, ["id", "title", "description", "size"]);
export const aspectRatio = helper(aspectRatioNode, ["ratio"]);
export const attachment = helper(attachmentNode, [
	"name",
	"size",
	"state",
	"progress",
	"error",
	"preview",
	"href",
	"compact",
]);
export const attachmentGroup = plain(attachmentGroupNode);
export const calendar = helper(calendarNode, [
	"name",
	"value",
	"month",
	"min",
	"max",
	"locale",
	"label",
]);
export const rangeCalendar = helper(rangeCalendarNode, [
	"startName",
	"endName",
	"start",
	"end",
	"month",
	"months",
	"min",
	"max",
	"locale",
	"label",
]);
export const combobox = helper(comboboxNode, [
	"id",
	"items",
	"name",
	"value",
	"label",
	"placeholder",
	"empty",
]);
export const contextMenu = helper(contextMenuNode, ["id", "label"]);
export const copyButton = helper(copyButtonNode, ["value", "label", "variant", "size"]);
export const descriptionList = helper(descriptionListNode, ["items", "orientation"]);
export const datePicker = helper(datePickerNode, [
	"id",
	"name",
	"value",
	"label",
	"placeholder",
	"min",
	"max",
	"locale",
]);
export const dateRangePicker = helper(dateRangePickerNode, [
	"id",
	"startName",
	"endName",
	"start",
	"end",
	"month",
	"months",
	"label",
	"placeholder",
	"min",
	"max",
	"locale",
]);
export const dialog = helper(dialogNode, ["id", "title", "description", "closedby", "size"]);
export const dropzone = helper(dropzoneNode, [
	"name",
	"id",
	"accept",
	"multiple",
	"required",
	"disabled",
	"invalid",
	"title",
	"description",
	"browse",
]);
export const drawer = helper(drawerNode, ["id", "title", "description"]);
export const dialogFooter = plain(dialogFooterNode);
export const dropdown = helper(dropdownNode, ["id", "label"]);
export const empty = plain(emptyNode);
export const emptyMedia = plain(emptyMediaNode);
export const emptyTitle = plain(emptyTitleNode);
export const emptyDescription = plain(emptyDescriptionNode);
export const emptyContent = plain(emptyContentNode);
export const banner = helper(bannerNode, ["tone", "icon", "action", "dismissible", "dismissLabel"]);
export const notifications = helper(notificationsNode, [
	"id",
	"items",
	"now",
	"locale",
	"label",
	"empty",
]);
export const errorPage = helper(errorPageNode, ["status", "title", "message", "actions"]);
const AUTH = [
	"id",
	"action",
	"title",
	"description",
	"email",
	"error",
	"providers",
	"footer",
	"submit",
	"sending",
] as const;
export const login = helper(loginNode, [...AUTH, "remember", "forgotHref", "password", "sent"]);
export const signup = helper(signupNode, [...AUTH, "askName", "confirm", "terms"]);
export const field = helper(fieldNode, ["orientation", "invalid"]);
export const fieldLabel = helper(fieldLabelNode, ["for"]);
export const fieldDescription = helper(fieldDescriptionNode, ["id"]);
export const fieldError = helper(fieldErrorNode, ["id"]);
export const fieldSet = plain(fieldSetNode);
export const fieldLegend = plain(fieldLegendNode);
export const hoverCard = helper(hoverCardNode, ["id"]);
export const input = helper(inputNode, [
	"type",
	"name",
	"id",
	"value",
	"placeholder",
	"autocomplete",
	"required",
	"invalid",
]);
export const inputGroup = plain(inputGroupNode);

/**
 * A helper for an input drawn inside its frame: the extra attributes, such as
 * `data-bind`, go on the input, which is what they're for.
 */
const framed =
	<O extends object>(
		frame: (o: O, input: Child) => Node,
		input: (o: O) => Node,
		keys: ReadonlyArray<keyof O & string>,
	) =>
	(props?: Props<Partial<O>>, ...children: ReadonlyArray<HtmlValue>): Html => {
		const { options, extra } = split<O>(props as Props<O>, keys);
		return render(frame(options, slot(render(input(options), extra))), {}, children);
	};
const CONTROL = [
	"name",
	"id",
	"value",
	"placeholder",
	"required",
	"disabled",
	"invalid",
	"label",
] as const;
export const password = framed<PasswordOptions>(passwordNode, passwordInputNode, [
	...CONTROL,
	"autocomplete",
]);
export const search = framed<SearchOptions>(searchNode, searchInputNode, CONTROL);
export const numberField = framed<NumberFieldOptions>(numberFieldNode, numberInputNode, [
	...CONTROL,
	"min",
	"max",
	"step",
]);
export const inputGroupAddon = helper(inputGroupAddonNode, ["align"]);
export const item = helper(itemNode, ["variant", "size", "href"]);
export const itemMedia = plain(itemMediaNode);
export const itemContent = plain(itemContentNode);
export const itemTitle = plain(itemTitleNode);
export const itemDescription = plain(itemDescriptionNode);
export const itemActions = plain(itemActionsNode);
export const itemGroup = plain(itemGroupNode);
export const kbd = plain(kbdNode);
export const label = helper(labelNode, ["for"]);
export const menubar = helper(menubarNode, ["label"]);
export const meter = helper(meterNode, [
	"value",
	"min",
	"max",
	"label",
	"valueText",
	"warn",
	"danger",
	"id",
]);
export const menuItem = helper(menuItemNode, ["href", "variant", "disabled", "checked"]);
export const menuLabel = plain(menuLabelNode);
export const menuSeparator = plain(menuSeparatorNode);
export const menuShortcut = plain(menuShortcutNode);
export const menuCheck = plain(menuCheckNode);
export const navigationMenu = helper(navigationMenuNode, ["id", "items", "label"]);
export const otp = helper(otpNode, ["name", "id", "length", "pattern", "value", "label"]);
export const pageTabs = helper(pageTabsNode, ["items", "label"]);
export const pagination = helper(paginationNode, ["page", "pages", "href"]);
export const popover = helper(popoverNode, ["id", "label"]);
export const prose = plain(proseNode);
export const progress = helper(progressNode, ["value", "max", "label"]);
export const qrCode = helper(qrCodeNode, ["value", "label", "level"]);
export const relativeTime = helper(relativeTimeNode, ["date", "now", "locale"]);
export const rail = helper(railNode, ["items", "label", "footer"]);
export const resizable = helper(resizableNode, ["direction"]);
export const resizablePanel = helper(resizablePanelNode, ["size"]);
export const resizableHandle = helper(resizableHandleNode, ["withHandle"]);
export const scrollArea = helper(scrollAreaNode, ["label"]);
export const select = helper(selectNode, [
	"name",
	"id",
	"options",
	"value",
	"placeholder",
	"required",
	"invalid",
	"searchable",
]);
export const separator = helper(separatorNode, ["orientation"]);
export const sidebar = helper(sidebarNode, ["id", "label"]);
export const sidebarHeader = plain(sidebarHeaderNode);
export const sidebarContent = plain(sidebarContentNode);
export const sidebarFooter = plain(sidebarFooterNode);
export const sidebarGroup = helper(sidebarGroupNode, ["label"]);
export const sidebarMenu = plain(sidebarMenuNode);
export const sidebarLink = helper(sidebarLinkNode, ["href", "label", "icon", "current", "badge"]);
export const sidebarTrigger = helper(sidebarTriggerNode, ["sidebar"]);
export const sheet = helper(sheetNode, ["id", "title", "description", "side", "closedby"]);
export const skeleton = plain(skeletonNode);
export const slider = helper(sliderNode, ["name", "id", "value", "min", "max", "step", "label"]);
export const sparkline = helper(sparklineNode, ["values", "label", "type"]);
export const sortableList = helper(sortableListNode, ["items", "label", "handle", "name"]);
export const kanban = helper(kanbanNode, ["columns", "label", "handle"]);
export const spinner = helper(spinnerNode, ["label"]);
export const stat = helper(statNode, [
	"label",
	"value",
	"change",
	"changeLabel",
	"invert",
	"icon",
	"trend",
	"trendType",
]);
export const statGroup = plain(statGroupNode);
export const status = helper(statusNode, ["tone", "pulse"]);
export const table = plain(tableRootNode);
export const tableContainer = plain(tableContainerNode);
export const tableCaption = plain(tableCaptionNode);
export const tableHeader = plain(tableHeaderNode);
export const tableBody = plain(tableBodyNode);
export const tableFooter = plain(tableFooterNode);
export const tableRow = plain(tableRowNode);
export const tableHead = plain(tableHeadNode);
export const tableCell = plain(tableCellNode);
export const tableBlock = plain(tableBlockNode);
export const tableToolbar = plain(tableToolbarNode);
export const tableBulk = helper(tableBulkNode, ["count"]);
export const tableSelect = helper(tableSelectNode, ["all", "value", "name", "checked", "label"]);
export const tableSelectCell = helper(tableSelectCellNode, ["head"]);
export const tableRowActions = helper(tableRowActionsNode, ["id", "label"]);
export const tableFacet = helper(tableFacetNode, ["id", "label", "selected"]);
export const tableColumns = helper(tableColumnsNode, ["id", "label"]);
export const tabs = helper(tabsNode, ["id", "items", "value", "label"]);
export const textarea = helper(textareaNode, [
	"name",
	"id",
	"placeholder",
	"rows",
	"autoGrow",
	"maxRows",
	"required",
	"invalid",
]);
export const themeToggle = helper(themeToggleNode, ["scheme"]);
export const timePicker = helper(timePickerNode, [
	"name",
	"id",
	"value",
	"min",
	"max",
	"stepMinutes",
	"seconds",
	"required",
	"invalid",
	"label",
	"disabled",
	"locale",
	"hour12",
]);
export const dateField = helper(dateFieldNode, [
	"name",
	"id",
	"value",
	"min",
	"max",
	"time",
	"required",
	"invalid",
	"label",
	"disabled",
	"locale",
	"hour12",
]);
export const tagsInput = helper(tagsInputNode, [
	"name",
	"id",
	"value",
	"draft",
	"placeholder",
	"suggestions",
	"only",
	"disabled",
	"invalid",
	"label",
]);
export const timeline = helper(timelineNode, ["items", "label", "now"]);
export const toast = helper(toastNode, ["title", "description", "variant"]);
export const toaster = plain(toasterNode);
export const toggle = helper(toggleNode, ["pressed", "variant", "size"]);
export const toggleGroup = helper(toggleGroupNode, ["type", "label"]);
export const tooltip = helper(tooltipNode, ["id"]);
export const trace = helper(traceNode, ["spans", "label"]);
export const tree = helper(treeNode, ["items", "label", "move"]);
export const pageHeader = helper(pageHeaderNode, [
	"title",
	"description",
	"breadcrumbs",
	"actions",
]);
export const toolbar = helper(toolbarNode, ["label", "filters", "actions"]);
export const stepper = helper(stepperNode, ["steps", "current", "orientation", "label"]);
export const switcher = helper(
	(o: Parameters<typeof switcherNode>[0]) => switcherNode(o),
	["id", "items", "value", "name", "label", "footer"],
);
export const splitView = helper(splitNode, [
	"start",
	"end",
	"direction",
	"size",
	"label",
	"withHandle",
]);
export const stack = helper(stackNode, ["gap", "align"]);
export const cluster = helper(clusterNode, ["gap", "align", "justify", "nowrap"]);
