import type { View } from "effect/ui";

import type { TrustedHtml } from "../html.ts";
/**
 * The Kit's Effect UI builders, `Ui.<name>(h, options)`. Each draws its
 * component's markup on a typed `h` builder and returns it, so `.on`,
 * `.attrs` and `.children` keep chaining; children go after the component's
 * own parts.
 */
import {
	accordionNode,
	collapsibleNode,
	type AccordionOptions,
} from "./components/accordion/accordion.ts";
import {
	alertDescriptionNode,
	alertNode,
	alertTitleNode,
	type AlertOptions,
} from "./components/alert/alert.ts";
import {
	aspectRatioNode,
	type AspectRatioOptions,
} from "./components/aspect-ratio/aspect-ratio.ts";
import {
	attachmentGroupNode,
	attachmentNode,
	type AttachmentOptions,
} from "./components/attachment/attachment.ts";
import {
	authEmailInputNode,
	loginNode,
	signupNode,
	type LoginOptions,
	type SignupOptions,
} from "./components/auth/auth.ts";
import {
	avatarGroupNode,
	avatarNode,
	type AvatarGroupOptions,
	type AvatarOptions,
} from "./components/avatar/avatar.ts";
import { badgeNode, type BadgeOptions } from "./components/badge/badge.ts";
import { bannerDismissNode, bannerNode, type BannerOptions } from "./components/banner/banner.ts";
import { breadcrumbNode, type Crumb } from "./components/breadcrumb/breadcrumb.ts";
import {
	buttonGroupNode,
	buttonLinkNode,
	buttonNode,
	type ButtonGroupOptions,
	type ButtonLinkOptions,
	type ButtonOptions,
} from "./components/button/button.ts";
import {
	cardActionNode,
	cardContentNode,
	cardDescriptionNode,
	cardFooterNode,
	cardHeaderNode,
	cardNode,
	cardTitleNode,
} from "./components/card/card.ts";
import { carouselNode, type CarouselOptions } from "./components/carousel/carousel.ts";
import { chartNode, type ChartOptions } from "./components/chart/chart.ts";
import { pieChartNode, type PieChartOptions } from "./components/chart/pie.ts";
import { radialChartNode, type RadialChartOptions } from "./components/chart/radial.ts";
import {
	bubbleGroupNode,
	bubbleNode,
	markerNode,
	messageNode,
	type BubbleGroupOptions,
	type BubbleOptions,
	type MarkerOptions,
	type MessageOptions,
} from "./components/chat/chat.ts";
import {
	composerInputNode,
	composerNode,
	type ComposerOptions,
} from "./components/chat/composer.ts";
import {
	messageScrollerNode,
	olderButtonNode,
	type MessageScrollerOptions,
} from "./components/chat/scroller.ts";
import {
	checkboxGroupAllNode,
	checkboxGroupBoxNode,
	checkboxGroupNode,
	checkboxGroupState,
	checkboxNode,
	radioGroupNode,
	switchNode,
	type CheckboxGroupOption,
	type CheckboxGroupOptions,
	type CheckboxOptions,
	type RadioGroupOptions,
} from "./components/checkbox/checkbox.ts";
import { codeBlockNode, type CodeBlockOptions } from "./components/code-block/code-block.ts";
import { commandNode, type CommandOptions } from "./components/command/command.ts";
import { copyButtonNode, type CopyButtonOptions } from "./components/copy-button/copy-button.ts";
import {
	dateFieldNode,
	segmentedInputNode,
	timePickerNode,
	type DateFieldOptions,
	type TimePickerOptions,
} from "./components/date-field/date-field.ts";
import {
	descriptionListNode,
	type DescriptionListOptions,
} from "./components/description-list/description-list.ts";
import {
	alertDialogNode,
	dialogFooterNode,
	dialogNode,
	type AlertDialogOptions,
	type DialogOptions,
} from "./components/dialog/dialog.ts";
import { takenFiles } from "./components/dropzone/accepts.ts";
import {
	dropzoneInputNode,
	dropzoneNode,
	type DropzoneOptions,
} from "./components/dropzone/dropzone.ts";
import {
	emptyContentNode,
	emptyDescriptionNode,
	emptyMediaNode,
	emptyNode,
	emptyTitleNode,
} from "./components/empty/empty.ts";
import { errorPageNode, type ErrorPageOptions } from "./components/error-page/error-page.ts";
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
	type FieldOptions,
	type InputOptions,
	type LabelOptions,
	type TextareaOptions,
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
import {
	inputGroupAddonNode,
	inputGroupNode,
	type InputGroupAddonOptions,
} from "./components/input-group/input-group.ts";
import {
	itemActionsNode,
	itemContentNode,
	itemDescriptionNode,
	itemGroupNode,
	itemMediaNode,
	itemNode,
	itemTitleNode,
	type ItemOptions,
} from "./components/item/item.ts";
import { kbdNode } from "./components/kbd/kbd.ts";
import {
	clusterNode,
	stackNode,
	type ClusterOptions,
	type StackOptions,
} from "./components/layout/layout.ts";
import {
	dropdownNode,
	menubarNode,
	menuCheckNode,
	menuItemNode,
	menuLabelNode,
	menuSeparatorNode,
	menuShortcutNode,
	type MenuItemOptions,
	type MenuOptions,
} from "./components/menu/menu.ts";
import { meterNode, type MeterOptions } from "./components/meter/meter.ts";
import {
	navigationMenuNode,
	type NavigationEntry,
} from "./components/navigation-menu/navigation-menu.ts";
import {
	notificationsNode,
	type NotificationsOptions,
} from "./components/notifications/notifications.ts";
import { otpInputNode, otpNode, type OtpOptions } from "./components/otp/otp.ts";
import { pageHeaderNode, type PageHeaderOptions } from "./components/page-header/page-header.ts";
import { paginationNode, type PaginationOptions } from "./components/pagination/pagination.ts";
import {
	hoverCardNode,
	popoverNode,
	tooltipNode,
	type PopoverOptions,
	type TooltipOptions,
} from "./components/popover/popover.ts";
import { progressNode, type ProgressOptions } from "./components/progress/progress.ts";
import { qrCodeNode, type QrCodeOptions } from "./components/qr-code/qr-code.ts";
import {
	relativeTimeNode,
	type RelativeTimeOptions,
} from "./components/relative-time/relative-time.ts";
import {
	resizableNode,
	resizableHandleNode,
	resizablePanelNode,
	type ResizableHandleOptions,
	type ResizableOptions,
	type ResizablePanelOptions,
} from "./components/resizable/resizable.ts";
import { scrollAreaNode, type ScrollAreaOptions } from "./components/scroll-area/scroll-area.ts";
import { selectNode, type SelectOptions } from "./components/select/select.ts";
import { separatorNode, type SeparatorOptions } from "./components/separator/separator.ts";
import {
	drawerNode,
	sheetNode,
	type DrawerOptions,
	type SheetOptions,
} from "./components/sheet/sheet.ts";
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
	type RailItem,
	type SidebarLinkOptions,
	type SidebarOptions,
} from "./components/sidebar/sidebar.ts";
import { skeletonNode } from "./components/skeleton/skeleton.ts";
import { sliderNode, type SliderOptions } from "./components/slider/slider.ts";
import { kanbanNode, type KanbanOptions } from "./components/sortable/kanban.ts";
import {
	sortableListNode,
	sortableOrder,
	sortableValueNode,
	type SortableListOptions,
} from "./components/sortable/sortable.ts";
import { spinnerNode, type SpinnerOptions } from "./components/spinner/spinner.ts";
import { splitNode, type SplitOptions } from "./components/split/split.ts";
import { sparklineNode, type SparklineOptions } from "./components/stat/sparkline.ts";
import { statGroupNode, statNode, type StatOptions } from "./components/stat/stat.ts";
import { statusNode, type StatusOptions } from "./components/status/status.ts";
import { stepperNode, type StepperOptions } from "./components/stepper/stepper.ts";
import {
	switcherInputNode,
	switcherNode,
	type SwitcherOptions,
} from "./components/switcher/switcher.ts";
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
	type TableBulkOptions,
	type TableFacetOptions,
	type TableSelectOptions,
} from "./components/table/table.ts";
import { pageTabsNode, type PageTab } from "./components/tabs/tabs.ts";
import {
	tagRemoveNode,
	tagsInputNode,
	tagsTextNode,
	type TagsInputOptions,
} from "./components/tags-input/tags-input.ts";
import { addTags } from "./components/tags-input/tags.ts";
import { themeToggleNode, type Scheme } from "./components/theme-toggle/theme-toggle.ts";
import { timelineNode, type TimelineOptions } from "./components/timeline/timeline.ts";
import { toasterNode, toastNode, type ToastOptions } from "./components/toast/toast.ts";
import { toggleGroupNode, type ToggleGroupOptions } from "./components/toggle/toggle-group.ts";
import { toggleNode, type ToggleOptions } from "./components/toggle/toggle.ts";
import { toolbarNode, type ToolbarOptions } from "./components/toolbar/toolbar.ts";
import { traceNode, type TraceSpan } from "./components/trace/trace.ts";
import {
	treeNode,
	treeValueNode,
	type TreeMove,
	type TreeOptions,
} from "./components/tree/tree.ts";
import { proseChildren } from "./components/typography/prose-html.ts";
import { proseNode } from "./components/typography/typography.ts";
import { apply, type H } from "./core/effect.ts";
import { iconNode, slot, type Attrs, type Node } from "./core/node.ts";
import type { IconName } from "./icons/names.ts";

export { closeDialog, openDialog } from "./components/dialog/dialog.ts";
export { openMenu } from "./components/menu/menu.ts";
export { hoverCardFor, openPopover, tooltipFor } from "./components/popover/popover.ts";

/** A Lucide icon, by its name: only the icons an App uses are served. */
export const icon = <M>(h: H<M>, name: IconName, attrs: Attrs = {}) =>
	apply(h, h.svg, iconNode(name, attrs));

export const accordion = <M>(h: H<M>, o: AccordionOptions) => apply(h, h.div, accordionNode(o));
export const collapsible = <M>(h: H<M>, o: { readonly title: string; readonly open?: boolean }) =>
	apply(h, h.details, collapsibleNode(o));
export const alert = <M>(h: H<M>, o: AlertOptions = {}) => apply(h, h.div, alertNode(o));
export const alertTitle = <M>(h: H<M>) => apply(h, h.div, alertTitleNode());
export const alertDescription = <M>(h: H<M>) => apply(h, h.div, alertDescriptionNode());
export const avatar = <M>(h: H<M>, o: AvatarOptions = {}) => apply(h, h.span, avatarNode(o));
export const avatarGroup = <M>(h: H<M>, o: AvatarGroupOptions) =>
	apply(h, h.div, avatarGroupNode(o));
export const badge = <M>(h: H<M>, o: BadgeOptions = {}) => apply(h, h.span, badgeNode(o));
export const breadcrumb = <M>(h: H<M>, o: { readonly items: ReadonlyArray<Crumb> }) =>
	apply(h, h.nav, breadcrumbNode(o));
export const bubble = <M>(h: H<M>, o: BubbleOptions = {}) => apply(h, h.div, bubbleNode(o));
export const bubbleGroup = <M>(h: H<M>, o: BubbleGroupOptions = {}) =>
	apply(h, h.div, bubbleGroupNode(o));
export interface ComposerPageOptions<M> extends ComposerOptions {
	/** The text in the field: keep it in the Model, and empty it once sent. */
	readonly value?: string;
	readonly onInput?: ((value: string) => M) | undefined;
	/** The text, trimmed, on Enter or the send button; never empty. */
	readonly onSend?: ((text: string) => M) | undefined;
}
/** A form for writing a message: Enter sends, Shift+Enter starts a new line. */
export const composer = <M>(h: H<M>, o: ComposerPageOptions<M> = {}) => {
	let input = apply(h, h.textarea, composerInputNode(o));
	if (o.value !== undefined) input = input.value(o.value);
	if (o.onInput) {
		const onInput = o.onInput;
		input = input.on("input", (event) => onInput(event.value));
	}
	const form = apply(h, h.form, composerNode(o, input));
	const onSend = o.onSend;
	if (!onSend) return form;
	const name = o.name ?? "message";
	return form.on("submit", ({ fields }) => {
		const text = (fields[name] ?? "").trim();
		return text === "" ? undefined : onSend(text);
	});
};
export const marker = <M>(h: H<M>, o: MarkerOptions = {}) => apply(h, h.div, markerNode(o));
export const message = <M>(h: H<M>, o: MessageOptions = {}) => apply(h, h.article, messageNode(o));
export interface MessageScrollerPageOptions<M> extends MessageScrollerOptions {
	/** The older button was pressed; it shows with `older`, or with this alone. */
	readonly onLoadOlder?: (() => M) | undefined;
}
/**
 * A conversation that keeps to its newest message unless the reader has
 * scrolled up. Its children are the messages; give it a height.
 */
export const messageScroller = <M>(h: H<M>, o: MessageScrollerPageOptions<M> = {}) => {
	const onLoadOlder = o.onLoadOlder;
	if (!onLoadOlder) return apply(h, h.div, messageScrollerNode(o));
	const options = { ...o, older: o.older ?? true };
	const older = apply(h, h.button, olderButtonNode(options)).on("click", () => onLoadOlder());
	return apply(h, h.div, messageScrollerNode(options, older));
};
export const button = <M>(h: H<M>, o: ButtonOptions = {}) => apply(h, h.button, buttonNode(o));
export const buttonLink = <M>(h: H<M>, o: ButtonLinkOptions) => apply(h, h.a, buttonLinkNode(o));
export const buttonGroup = <M>(h: H<M>, o: ButtonGroupOptions = {}) =>
	apply(h, h.div, buttonGroupNode(o));
export const card = <M>(h: H<M>) => apply(h, h.div, cardNode());
export const cardHeader = <M>(h: H<M>) => apply(h, h.div, cardHeaderNode());
export const cardTitle = <M>(h: H<M>) => apply(h, h.h3, cardTitleNode());
export const cardDescription = <M>(h: H<M>) => apply(h, h.p, cardDescriptionNode());
export const cardAction = <M>(h: H<M>) => apply(h, h.div, cardActionNode());
export const cardContent = <M>(h: H<M>) => apply(h, h.div, cardContentNode());
export const cardFooter = <M>(h: H<M>) => apply(h, h.div, cardFooterNode());
export const carousel = <M>(h: H<M>, o: CarouselOptions) => apply(h, h.div, carouselNode(o));
export const chart = <M>(h: H<M>, o: ChartOptions) => apply(h, h.figure, chartNode(o));
export const pieChart = <M>(h: H<M>, o: PieChartOptions) => apply(h, h.figure, pieChartNode(o));
export const radialChart = <M>(h: H<M>, o: RadialChartOptions) =>
	apply(h, h.figure, radialChartNode(o));
export const checkbox = <M>(h: H<M>, o: CheckboxOptions = {}) => apply(h, h.input, checkboxNode(o));
export interface CheckboxGroupPageOptions<M> extends CheckboxGroupOptions {
	/** The picked values after a box is pressed, in the options' order. */
	readonly onChange?: ((value: ReadonlyArray<string>) => M) | undefined;
}
/** Checkboxes for picking several of a list; `all` adds a box that picks all or none. */
export const checkboxGroup = <M>(h: H<M>, o: CheckboxGroupPageOptions<M>) => {
	const { picked, all, some } = checkboxGroupState(o);
	const inOrder = (values: ReadonlySet<string>) =>
		o.options.map((option) => option.value).filter((value) => values.has(value));
	const onChange = o.onChange;
	const box = (option: CheckboxGroupOption) => {
		const input = apply(h, h.input, checkboxGroupBoxNode(o, option)).checked(
			picked.has(option.value),
		);
		return slot(
			onChange
				? input.on("change", ({ checked }) => {
						const next = new Set(picked);
						if (checked) next.add(option.value);
						else next.delete(option.value);
						return onChange(inOrder(next));
					})
				: input,
		);
	};
	const allBox = apply(h, h.input, checkboxGroupAllNode(o))
		.checked(all)
		.prop("indeterminate", some);
	const enabled = o.options.filter((option) => !option.disabled).map((option) => option.value);
	return apply(
		h,
		h.fieldset,
		checkboxGroupNode(
			o,
			box,
			slot(
				onChange
					? allBox.on("change", ({ checked }) => {
							const next = new Set(picked);
							for (const value of enabled) {
								if (checked) next.add(value);
								else next.delete(value);
							}
							return onChange(inOrder(next));
						})
					: allBox,
			),
		),
	);
};
export const switchInput = <M>(h: H<M>, o: CheckboxOptions = {}) =>
	apply(h, h.input, switchNode(o));
export const radioGroup = <M>(h: H<M>, o: RadioGroupOptions) => apply(h, h.div, radioGroupNode(o));
export const codeBlock = <M>(h: H<M>, o: CodeBlockOptions) => apply(h, h.figure, codeBlockNode(o));
export const command = <M>(h: H<M>, o: CommandOptions) => apply(h, h.dialog, commandNode(o));
export const alertDialog = <M>(h: H<M>, o: AlertDialogOptions) =>
	apply(h, h.dialog, alertDialogNode(o));
/** A file attached or on its way; buttons given as children sit at its end. */
export const attachment = <M>(h: H<M>, o: AttachmentOptions) => apply(h, h.div, attachmentNode(o));
export const attachmentGroup = <M>(h: H<M>) => apply(h, h.div, attachmentGroupNode());
export const aspectRatio = <M>(h: H<M>, o: AspectRatioOptions = {}) =>
	apply(h, h.div, aspectRatioNode(o));
export const dialog = <M>(h: H<M>, o: DialogOptions) => apply(h, h.dialog, dialogNode(o));
export interface DropzonePageOptions<M> extends DropzoneOptions {
	/** The files picked or dropped, those `accept` takes, one unless `multiple`. */
	readonly onFiles?: ((files: ReadonlyArray<File>) => M) | undefined;
}
/**
 * A zone that takes files dropped on it or picked with its button. A Command
 * can't carry files: upload them with a multipart form posted to an Endpoint.
 * Without `onFiles` the form sends the picked files; keep only names and sizes
 * in the Model.
 */
export const dropzone = <M>(h: H<M>, o: DropzonePageOptions<M> = {}) => {
	const onFiles = o.onFiles;
	if (!onFiles) return apply(h, h.label, dropzoneNode(o));
	const take = (files: ReadonlyArray<File>) => {
		const taken = takenFiles(files, o.accept, o.multiple);
		return taken.length > 0 ? onFiles(taken) : undefined;
	};
	// `.value("")` empties the input once it's read, so the same file can be picked again.
	const input = apply(h, h.input, dropzoneInputNode(o))
		.value("")
		.on("change", ({ files }) => take(files));
	const zone = apply(h, h.label, dropzoneNode(o, slot(input)));
	return o.disabled
		? zone
		: zone
				.dropTarget({ accepts: ["Files"], dropEffect: "copy" })
				.on("drop", ({ files }) => take(files));
};
export const drawer = <M>(h: H<M>, o: DrawerOptions) => apply(h, h.dialog, drawerNode(o));
export const dialogFooter = <M>(h: H<M>) => apply(h, h.div, dialogFooterNode());
export const dropdown = <M>(h: H<M>, o: MenuOptions) => apply(h, h.div, dropdownNode(o));
export const empty = <M>(h: H<M>) => apply(h, h.div, emptyNode());
export const emptyMedia = <M>(h: H<M>) => apply(h, h.div, emptyMediaNode());
export const emptyTitle = <M>(h: H<M>) => apply(h, h.h3, emptyTitleNode());
export const emptyDescription = <M>(h: H<M>) => apply(h, h.p, emptyDescriptionNode());
export const emptyContent = <M>(h: H<M>) => apply(h, h.div, emptyContentNode());
export interface BannerPageOptions<M> extends BannerOptions {
	/** Its dismiss button was pressed; the Kit's script hides it either way. */
	readonly onDismiss?: () => M;
}
/** A full-width announcement bar; the message is its children. */
export const banner = <M>(h: H<M>, o: BannerPageOptions<M> = {}) => {
	const { onDismiss, ...rest } = o;
	const dismiss =
		onDismiss && slot(apply(h, h.button, bannerDismissNode(rest)).on("click", () => onDismiss()));
	return apply(h, h.div, bannerNode(rest, dismiss));
};
export interface NotificationsPageOptions<M> extends NotificationsOptions {
	/** An unread notification was clicked: mark it read in the Model. */
	readonly onRead?: (id: string) => M;
	/** `Mark all read` was pressed. */
	readonly onReadAll?: () => M;
}
/** A bell with the unread count that opens the notifications, read state kept in the Model. */
export const notifications = <M>(h: H<M>, o: NotificationsPageOptions<M>) => {
	const { onRead, onReadAll, ...rest } = o;
	return apply(
		h,
		h.div,
		notificationsNode(rest, {
			...(onRead && {
				item: (n, node) =>
					n.read
						? node
						: slot(
								apply(
									h,
									n.href === undefined ? h.button : (h.a as unknown as typeof h.button),
									node,
								).on("click", () => onRead(n.id)),
							),
			}),
			...(onReadAll && {
				readAll: (node) => slot(apply(h, h.button, node).on("click", () => onReadAll())),
			}),
		}),
	);
};
/** A whole page's error, such as a 404, with its actions. */
export const errorPage = <M>(h: H<M>, o: ErrorPageOptions) => apply(h, h.section, errorPageNode(o));
/** A sign-in card posting `email`, `password` and `remember`; markup only. */
/** What `Ui.login`'s form holds when sent: `password` is empty without one. */
export interface LoginFields {
	readonly email: string;
	readonly password: string;
	readonly remember: boolean;
}
export interface LoginPageOptions<M> extends LoginOptions {
	/** The email in the field: keep it in the Model. */
	readonly value?: string;
	readonly onEmail?: ((email: string) => M) | undefined;
	/** The form, sent: the Page's `update` runs a Command from it, and nothing is posted. */
	readonly onSubmit?: ((fields: LoginFields) => M) | undefined;
}
/** A sign-in card; see {@link LoginOptions}. On a Page, `onSubmit` sends it through the Model. */
export const login = <M>(h: H<M>, o: LoginPageOptions<M> = {}) => {
	const { value, onEmail, onSubmit, ...rest } = o;
	let input: unknown;
	if (value !== undefined || onEmail) {
		let built = apply(h, h.input, authEmailInputNode(rest.id ?? "login", rest));
		if (value !== undefined) built = built.value(value);
		if (onEmail) built = built.on("input", (event) => onEmail(event.value));
		input = built;
	}
	const form = apply(h, h.form, loginNode(rest, input));
	if (!onSubmit) return form;
	return form.on("submit", ({ fields }) =>
		onSubmit({
			email: (fields["email"] ?? "").trim(),
			password: fields["password"] ?? "",
			remember: fields["remember"] === "1",
		}),
	);
};
/** A sign-up card posting `name`, `email`, `password` and the rest asked; markup only. */
export const signup = <M>(h: H<M>, o: SignupOptions = {}) => apply(h, h.form, signupNode(o));
export const field = <M>(h: H<M>, o: FieldOptions = {}) => apply(h, h.div, fieldNode(o));
export const fieldLabel = <M>(h: H<M>, o: LabelOptions = {}) =>
	apply(h, h.label, fieldLabelNode(o));
export const fieldDescription = <M>(h: H<M>, o: { readonly id?: string } = {}) =>
	apply(h, h.p, fieldDescriptionNode(o));
export const fieldError = <M>(h: H<M>, o: { readonly id?: string } = {}) =>
	apply(h, h.p, fieldErrorNode(o));
export const fieldSet = <M>(h: H<M>) => apply(h, h.fieldset, fieldSetNode());
export const fieldLegend = <M>(h: H<M>) => apply(h, h.legend, fieldLegendNode());
export const hoverCard = <M>(h: H<M>, o: TooltipOptions) => apply(h, h.div, hoverCardNode(o));
export const input = <M>(h: H<M>, o: InputOptions = {}) => apply(h, h.input, inputNode(o));
export const inputGroup = <M>(h: H<M>) => apply(h, h.div, inputGroupNode());
export const inputGroupAddon = <M>(h: H<M>, o: InputGroupAddonOptions = {}) =>
	apply(h, h.div, inputGroupAddonNode(o));
/** A field's text as it's typed, or as its buttons change it. */
export interface FieldInput<M> {
	readonly onInput?: ((value: string) => M) | undefined;
}
/** Draws a field's input on `h.input`, so its value and `input` stay the Page's. */
const fieldInput = <M>(h: H<M>, node: Node, o: { readonly value?: string } & FieldInput<M>) => {
	let input = apply(h, h.input, node);
	if (o.value !== undefined) input = input.value(o.value);
	if (o.onInput) {
		const onInput = o.onInput;
		input = input.on("input", (event) => onInput(event.value));
	}
	return slot(input);
};
/** A password with a button that shows it. */
export const password = <M>(h: H<M>, o: PasswordOptions & FieldInput<M> = {}) =>
	apply(h, h.div, passwordNode(o, fieldInput(h, passwordInputNode(o), o)));
/** A search field with an icon and a button that clears it. */
export const search = <M>(h: H<M>, o: SearchOptions & FieldInput<M> = {}) =>
	apply(h, h.div, searchNode(o, fieldInput(h, searchInputNode(o), o)));
/** A number between a minus and a plus button. */
export const numberField = <M>(h: H<M>, o: NumberFieldOptions & FieldInput<M> = {}) =>
	apply(h, h.div, numberFieldNode(o, fieldInput(h, numberInputNode(o), o)));
/** A row; with `href`, the whole row is a link. */
export function item<M>(h: H<M>, o: ItemOptions & { readonly href: string }): H<M>["a"];
export function item<M>(h: H<M>, o?: ItemOptions): H<M>["div"];
export function item<M>(h: H<M>, o: ItemOptions = {}): unknown {
	return o.href === undefined ? apply(h, h.div, itemNode(o)) : apply(h, h.a, itemNode(o));
}
export const itemMedia = <M>(h: H<M>) => apply(h, h.div, itemMediaNode());
export const itemContent = <M>(h: H<M>) => apply(h, h.div, itemContentNode());
export const itemTitle = <M>(h: H<M>) => apply(h, h.div, itemTitleNode());
export const itemDescription = <M>(h: H<M>) => apply(h, h.p, itemDescriptionNode());
export const itemActions = <M>(h: H<M>) => apply(h, h.div, itemActionsNode());
export const itemGroup = <M>(h: H<M>) => apply(h, h.div, itemGroupNode());
export const copyButton = <M>(h: H<M>, o: CopyButtonOptions) =>
	apply(h, h.button, copyButtonNode(o));
export const descriptionList = <M>(h: H<M>, o: DescriptionListOptions) =>
	apply(h, h.dl, descriptionListNode(o));
export const kbd = <M>(h: H<M>) => apply(h, h.kbd, kbdNode());
export const meter = <M>(h: H<M>, o: MeterOptions) => apply(h, h.div, meterNode(o));
export const label = <M>(h: H<M>, o: LabelOptions = {}) => apply(h, h.label, labelNode(o));
export const menubar = <M>(h: H<M>, o: { readonly label?: string } = {}) =>
	apply(h, h.div, menubarNode(o));
/** A dropdown's item: a link with `href`, else a button. */
export const menuItem = <M>(h: H<M>, o: MenuItemOptions = {}) =>
	apply(h, o.href === undefined ? h.button : (h.a as unknown as typeof h.button), menuItemNode(o));
export const menuLabel = <M>(h: H<M>) => apply(h, h.div, menuLabelNode());
export const menuSeparator = <M>(h: H<M>) => apply(h, h.div, menuSeparatorNode());
export const menuShortcut = <M>(h: H<M>) => apply(h, h.span, menuShortcutNode());
export const menuCheck = <M>(h: H<M>) => apply(h, h.svg, menuCheckNode());
export const navigationMenu = <M>(
	h: H<M>,
	o: {
		readonly id: string;
		readonly items: ReadonlyArray<NavigationEntry>;
		readonly label?: string;
	},
) => apply(h, h.nav, navigationMenuNode(o));
export interface OtpPageOptions<M> extends OtpOptions {
	/** The code as it's typed, already rid of characters it doesn't take. */
	readonly onInput?: (value: string) => M;
}
/** A one-time code: a box per character over one input; `value` keeps it in the Model. */
export const otp = <M>(h: H<M>, o: OtpPageOptions<M> = {}) => {
	const { value, onInput, ...rest } = o;
	let input = apply(h, h.input, otpInputNode(rest));
	if (value !== undefined) input = input.value(value);
	if (onInput) input = input.on("input", (event) => onInput(event.value));
	return apply(h, h.div, otpNode(o, slot(input)));
};
/** The hidden input a date field or time picker keeps its value in, on `h.input`. */
const segmentedInput = <M>(
	h: H<M>,
	o: { readonly name?: string; readonly value?: string } & FieldInput<M>,
) => {
	let input = apply(h, h.input, segmentedInputNode(o));
	if (o.value !== undefined) input = input.value(o.value);
	if (o.onInput) {
		const onInput = o.onInput;
		input = input.on("input", (event) => onInput(event.value));
	}
	return slot(input);
};
/** A time of day, `HH:mm`, typed a part at a time or picked from its list; `onInput` sees each whole time. */
export const timePicker = <M>(h: H<M>, o: TimePickerOptions & FieldInput<M> = {}) =>
	apply(h, h.div, timePickerNode(o, segmentedInput(h, o)));
/** A tags input's tags and the text not yet added. */
export interface TagsState {
	readonly value: ReadonlyArray<string>;
	readonly draft: string;
}
export interface TagsInputPageOptions<M> extends Omit<TagsInputOptions, "value" | "draft"> {
	readonly state: TagsState;
	readonly onChange: (state: TagsState) => M;
}
/**
 * Tags typed into one field, kept in the Model: Enter or a comma adds the
 * draft, Backspace in an empty field takes the last back, a tag's × takes it out.
 */
export const tagsInput = <M>(h: H<M>, o: TagsInputPageOptions<M>) => {
	const { value, draft } = o.state;
	const only = o.only ? o.suggestions : undefined;
	const add = (text: string, rest = "") => {
		const next = addTags(value, text, only);
		return next.length === value.length ? undefined : o.onChange({ value: next, draft: rest });
	};
	const text = apply(h, h.input, tagsTextNode(o))
		.value(draft)
		.on("input", ({ value: typed, inputType }) => {
			const cut = typed.lastIndexOf(",");
			const picked = inputType !== "insertText" && o.suggestions?.includes(typed);
			return (
				(picked
					? add(typed)
					: cut >= 0
						? add(typed.slice(0, cut), typed.slice(cut + 1))
						: undefined) ?? o.onChange({ value, draft: typed })
			);
		})
		.on(
			"keydown",
			({ key, composing }) => {
				if (composing) return undefined;
				if (key === "Enter" && draft.trim()) return add(draft) ?? o.onChange({ value, draft });
				if (key === "Backspace" && draft === "" && value.length > 0)
					return o.onChange({ value: value.slice(0, -1), draft });
				return undefined;
			},
			{ preventDefault: true },
		);
	const remove = (tag: string) =>
		slot(
			apply(h, h.button, tagRemoveNode(tag, o.disabled)).on("click", () =>
				o.onChange({ value: value.filter((v) => v !== tag), draft }),
			),
		);
	return apply(h, h.div, tagsInputNode({ ...o, value }, slot(text), remove));
};
/** A day, `YYYY-MM-DD`, typed a part at a time; `onInput` sees each whole date. */
export const dateField = <M>(h: H<M>, o: DateFieldOptions & FieldInput<M> = {}) =>
	apply(h, h.div, dateFieldNode(o, segmentedInput(h, o)));
export const pageTabs = <M>(
	h: H<M>,
	o: { readonly items: ReadonlyArray<PageTab>; readonly label?: string },
) => apply(h, h.nav, pageTabsNode(o));
export const pagination = <M>(h: H<M>, o: PaginationOptions) => apply(h, h.nav, paginationNode(o));
export const popover = <M>(h: H<M>, o: PopoverOptions) => apply(h, h.div, popoverNode(o));
/** Long-form text. Given `html` from a trusted renderer, it draws that markup as its children. */
export const prose = <M>(h: H<M>, o: { readonly html?: TrustedHtml } = {}) =>
	apply(
		h,
		h.div,
		o.html === undefined ? proseNode() : { ...proseNode(), children: proseChildren(h, o.html) },
	);
export const progress = <M>(h: H<M>, o: ProgressOptions = {}) =>
	apply(h, h.progress, progressNode(o));
export const rail = <M>(
	h: H<M>,
	o: {
		readonly items: ReadonlyArray<RailItem>;
		readonly label?: string;
		/** At the rail's foot on a wide screen and its end on a phone, such as an account menu. */
		readonly footer?: View.Input<M>;
	},
) => apply(h, h.nav, railNode(o));
export const resizable = <M>(h: H<M>, o: ResizableOptions = {}) =>
	apply(h, h.div, resizableNode(o));
export const resizablePanel = <M>(h: H<M>, o: ResizablePanelOptions = {}) =>
	apply(h, h.div, resizablePanelNode(o));
export const resizableHandle = <M>(h: H<M>, o: ResizableHandleOptions = {}) =>
	apply(h, h.div, resizableHandleNode(o));
export const scrollArea = <M>(h: H<M>, o: ScrollAreaOptions = {}) =>
	apply(h, h.div, scrollAreaNode(o));
export const select = <M>(h: H<M>, o: SelectOptions) => apply(h, h.select, selectNode(o));
export const separator = <M>(h: H<M>, o: SeparatorOptions = {}) =>
	apply(h, h.div, separatorNode(o));
export const sidebar = <M>(h: H<M>, o: SidebarOptions) => apply(h, h.nav, sidebarNode(o));
export const sidebarHeader = <M>(h: H<M>) => apply(h, h.div, sidebarHeaderNode());
export const sidebarContent = <M>(h: H<M>) => apply(h, h.div, sidebarContentNode());
export const sidebarFooter = <M>(h: H<M>) => apply(h, h.div, sidebarFooterNode());
export const sidebarGroup = <M>(h: H<M>, o: { readonly label?: string } = {}) =>
	apply(h, h.div, sidebarGroupNode(o));
export const sidebarMenu = <M>(h: H<M>) => apply(h, h.ul, sidebarMenuNode());
export const sidebarLink = <M>(h: H<M>, o: SidebarLinkOptions) =>
	apply(h, h.li, sidebarLinkNode(o));
export const sidebarTrigger = <M>(h: H<M>, o: { readonly sidebar: string }) =>
	apply(h, h.button, sidebarTriggerNode(o));
export const sheet = <M>(h: H<M>, o: SheetOptions) => apply(h, h.dialog, sheetNode(o));
export const skeleton = <M>(h: H<M>) => apply(h, h.div, skeletonNode());
export const slider = <M>(h: H<M>, o: SliderOptions = {}) => apply(h, h.input, sliderNode(o));
export const relativeTime = <M>(h: H<M>, o: RelativeTimeOptions) =>
	apply(h, h.time, relativeTimeNode(o));
export const sparkline = <M>(h: H<M>, o: SparklineOptions) => apply(h, h.svg, sparklineNode(o));
/** A QR code of `value`, as an SVG: a two-factor link from `Totp.uri`, say. */
export const qrCode = <M>(h: H<M>, o: QrCodeOptions) => apply(h, h.svg, qrCodeNode(o));
export interface SortableListPageOptions<M> extends SortableListOptions {
	/** The items' ids in their new order, after one is dropped somewhere new. */
	readonly onReorder?: ((order: ReadonlyArray<string>) => M) | undefined;
}
/**
 * A list whose items are dragged, or moved with Space and the arrow keys, into
 * a new order. With `onReorder` the Model keeps the order: draw `items` in it.
 */
export const sortableList = <M>(h: H<M>, o: SortableListPageOptions<M>) => {
	const onReorder = o.onReorder;
	if (!onReorder) return apply(h, h.div, sortableListNode(o));
	const input = apply(h, h.input, sortableValueNode(o, sortableOrder(o.items))).on(
		"change",
		({ value }) => onReorder(value.split(",").filter(Boolean)),
	);
	return apply(h, h.div, sortableListNode(o, slot(input)));
};
/** A card moved on a kanban board: from one column to another, or within one. */
export interface KanbanMove {
	readonly id: string;
	readonly from: string;
	readonly to: string;
	/** Its place in the `to` column, from 0. */
	readonly index: number;
}
export interface KanbanPageOptions<M> extends KanbanOptions {
	/** A card dropped somewhere new. The Model keeps the cards: move it there. */
	readonly onMove?: ((move: KanbanMove) => M) | undefined;
}
/** Columns of cards that are dragged, or moved with Space and the arrow keys, within and across columns. */
export const kanban = <M>(h: H<M>, o: KanbanPageOptions<M>) => {
	const onMove = o.onMove;
	if (!onMove) return apply(h, h.div, kanbanNode(o));
	const input = apply(h, h.input, sortableValueNode({}, "")).on("change", ({ value }) => {
		const move = JSON.parse(value) as KanbanMove;
		return onMove(move);
	});
	return apply(h, h.div, kanbanNode(o, slot(input)));
};
export const spinner = <M>(h: H<M>, o: SpinnerOptions = {}) => apply(h, h.span, spinnerNode(o));
export const stat = <M>(h: H<M>, o: StatOptions) => apply(h, h.div, statNode(o));
export const statGroup = <M>(h: H<M>) => apply(h, h.div, statGroupNode());
export const status = <M>(h: H<M>, o: StatusOptions = {}) => apply(h, h.span, statusNode(o));
export const timeline = <M>(h: H<M>, o: TimelineOptions) => apply(h, h.ol, timelineNode(o));
/** A plain table; `Ui.Table.view` is the Schema block that draws a Query's rows. */
export const tableRoot = <M>(h: H<M>) => apply(h, h.table, tableRootNode());
export const tableContainer = <M>(h: H<M>) => apply(h, h.div, tableContainerNode());
export const tableCaption = <M>(h: H<M>) => apply(h, h.caption, tableCaptionNode());
export const tableHeader = <M>(h: H<M>) => apply(h, h.thead, tableHeaderNode());
export const tableBody = <M>(h: H<M>) => apply(h, h.tbody, tableBodyNode());
export const tableFooter = <M>(h: H<M>) => apply(h, h.tfoot, tableFooterNode());
export const tableRow = <M>(h: H<M>) => apply(h, h.tr, tableRowNode());
export const tableHead = <M>(h: H<M>) => apply(h, h.th, tableHeadNode());
export const tableCell = <M>(h: H<M>) => apply(h, h.td, tableCellNode());
export const tableBlock = <M>(h: H<M>) => apply(h, h.div, tableBlockNode());
export const tableToolbar = <M>(h: H<M>) => apply(h, h.div, tableToolbarNode());
export const tableBulk = <M>(h: H<M>, o: TableBulkOptions = {}) =>
	apply(h, h.div, tableBulkNode(o));
/** A selection box; give it `.checked(...)` and `.on("change", ...)` from the Model. */
export const tableSelect = <M>(h: H<M>, o: TableSelectOptions = {}) =>
	apply(h, h.input, tableSelectNode(o));
/** The cell that holds a selection box; `head` for the header's. */
export const tableSelectCell = <M>(h: H<M>, o: { readonly head?: boolean } = {}) =>
	apply(h, o.head ? (h.th as unknown as typeof h.td) : h.td, tableSelectCellNode(o));
export const tableRowActions = <M>(h: H<M>, o: { readonly id: string; readonly label?: string }) =>
	apply(h, h.button, tableRowActionsNode(o));
export const tableFacet = <M>(h: H<M>, o: TableFacetOptions) =>
	apply(h, h.button, tableFacetNode(o));
export const tableColumns = <M>(h: H<M>, o: { readonly id: string; readonly label?: string }) =>
	apply(h, h.button, tableColumnsNode(o));
export const textarea = <M>(h: H<M>, o: TextareaOptions = {}) =>
	apply(h, h.textarea, textareaNode(o));
export const toast = <M>(h: H<M>, o: ToastOptions) => apply(h, h.div, toastNode(o));
export const toaster = <M>(h: H<M>) => apply(h, h.section, toasterNode());
export const toggle = <M>(h: H<M>, o: ToggleOptions = {}) => apply(h, h.button, toggleNode(o));
export const toggleGroup = <M>(h: H<M>, o: ToggleGroupOptions = {}) =>
	apply(h, h.div, toggleGroupNode(o));
export const tooltip = <M>(h: H<M>, o: TooltipOptions) => apply(h, h.div, tooltipNode(o));
export const trace = <M>(
	h: H<M>,
	o: { readonly spans: ReadonlyArray<TraceSpan>; readonly label?: string },
) => apply(h, h.ol, traceNode(o));
export type { TreeItem, TreeMove } from "./components/tree/tree.ts";
export interface TreePageOptions<M> extends TreeOptions {
	/** An item dropped somewhere new. The Model keeps the items: move it there. */
	readonly onMove?: ((move: TreeMove) => M) | undefined;
}
/** A nested list; with `onMove`, items are dragged, or moved with Space and the arrow keys, before, after or into another. */
export const tree = <M>(h: H<M>, o: TreePageOptions<M>) => {
	const onMove = o.onMove;
	if (!onMove) return o.move ? apply(h, h.div, treeNode(o)) : apply(h, h.ul, treeNode(o));
	const input = apply(h, h.input, treeValueNode()).on("change", ({ value }) =>
		onMove(JSON.parse(value) as TreeMove),
	);
	return apply(h, h.div, treeNode(o, slot(input)));
};
/** The scheme button; `ThemeToggle` is the component that runs it on a Page. */
export const themeToggleButton = <M>(h: H<M>, o: { readonly scheme?: Scheme } = {}) =>
	apply(h, h.button, themeToggleNode(o));
export const pageHeader = <M>(h: H<M>, o: PageHeaderOptions) =>
	apply(h, h.header, pageHeaderNode(o));
export const toolbar = <M>(h: H<M>, o: ToolbarOptions = {}) => apply(h, h.div, toolbarNode(o));
export const stepper = <M>(h: H<M>, o: StepperOptions) => apply(h, h.ol, stepperNode(o));
export interface SwitcherPageOptions<M> extends SwitcherOptions {
	/** The picked item's value, as it's picked. */
	readonly onSelect?: ((value: string) => M) | undefined;
}
/** A workspace or team switcher: a button that opens the Kit's menu of the others. */
export const switcher = <M>(h: H<M>, o: SwitcherPageOptions<M>) => {
	const { onSelect, ...rest } = o;
	const input = apply(h, h.input, switcherInputNode(rest));
	return apply(
		h,
		h.div,
		switcherNode(
			rest,
			slot(onSelect ? input.on("input", (event) => onSelect(event.value)) : input),
		),
	);
};
/** Two panes with a line between them, dragged or moved with the arrow keys. */
export const splitView = <M>(h: H<M>, o: SplitOptions) => apply(h, h.div, splitNode(o));
export const stack = <M>(h: H<M>, o: StackOptions = {}) => apply(h, h.div, stackNode(o));
export const cluster = <M>(h: H<M>, o: ClusterOptions = {}) => apply(h, h.div, clusterNode(o));
