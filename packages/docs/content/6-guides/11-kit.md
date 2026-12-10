---
icon: palette
---

# Kit

The Kit is spacefn's set of UI components: buttons, fields, dialogs, menus, tables, charts, a sidebar and the rest, in shadcn's look. It is one stylesheet and two ways to draw the same markup: Effect UI builders for Pages, and `html` helpers for Datastar pages. Each App's `theme.css` makes it look like its own.

Why a Kit? So an app looks finished from its first page, and you don't rebuild a date picker or a data table for every project. Every part draws its own UI, so it looks the same in every browser.

## Load it

An App loads the Kit from its stylesheet: the Kit first, then the App's Theme, then its own CSS.

```css [app/assets/site.css]
@import "spacefn/ui/kit.css";
@import "../theme.css";
@import "#lib/ui/base.css";
```

`kit.css` puts everything in the layers `ui.fonts, ui.theme, ui.base, ui.components, ui.utilities`, so the App's own CSS, outside any layer, wins over all of it. Each component's class is `ui-<name>`: `ui-button`, `ui-card`, `ui-sidebar`.

## The Theme

`app/theme.css` belongs to the App. The Kit's tokens default to shadcn's neutral; set any of them there. Give a colour as a `light-dark()` pair so it follows the scheme.

```css [app/theme.css]
:root {
	--primary: light-dark(oklch(0.55 0.2 260), oklch(0.7 0.15 260));
	--radius: 0.5rem;
	--font-sans: "Inter", system-ui, sans-serif;
}
```

`space make:theme --from <url>` rewrites `theme.css` from a [tweakcn](https://tweakcn.com) theme's URL. It replaces the whole file, so commit your edits first. In a Stack each App has its own, at `app/<app>/theme.css`.

The scheme follows the system until someone picks one with the theme toggle; the choice is kept in `localStorage`. Put `themeScript()`, from `spacefn/ui/kit`, in the page's head to apply it before the first paint, so a dark-mode visitor never sees a white flash.

## In a Page

`Ui` from `spacefn/ui/kit` draws each component on the Page's `h` and returns the builder, so you keep chaining `.attr`, `.on` and `.children`:

```ts [app/routes/index.ts]
import { Ui } from "spacefn/ui/kit";

view: (h, model) =>
	Ui.card(h).children(
		Ui.cardHeader(h).children(Ui.cardTitle(h).children("Todos")),
		Ui.cardContent(h).children(
			Ui.button(h, { variant: "outline" }).on("click", Message.ClearedDone()).children("Clear done"),
		),
	),
```

Components that open and close, like a dialog, a menu or a combobox, keep whether they're open in the Page's Model: they take the state and send the new one in a message, as the rest of the Page does.

A dialog, alert dialog, sheet or drawer is a native `<dialog>`: a button carrying `Ui.openDialog(id)` opens it and one carrying `Ui.closeDialog(id)` closes it, with no Model state. To ask from a message instead, such as a row's menu item, `Ui.confirmDialog(h, { open, title, description, confirm, destructive, onOpenChange, onConfirm })` is an alert dialog that the Model opens: focus starts on Cancel, and Cancel or Escape sends `onOpenChange(false)`. `Ui.contextMenu(h, { open, items, area, onOpenChange, onPick })` opens a menu at the pointer on a right-click or a long press over `area`, and keeps `open` in the Model as `Ui.menu` does.

A drawer also closes when dragged down by its handle or header. `Ui.resizable` holds `Ui.resizablePanel`s, each with an optional `size` share, and a `Ui.resizableHandle` between each two: drag it, or focus it and use the arrow keys, Home and End, to share the space. `Ui.select` keeps a `<select>`, so `.on("change", ...)` and forms see a plain one, but it opens the Kit's own list in place of the browser's picker. It has no `label` option: put it in a `Ui.field` with a `Ui.label` whose `for` is its `id`, or wrap it in a label, so its list is named after the label too; where no label is shown, name it with `.attr("aria-label", "Priority")`. From ten options the list has a search field (`searchable` turns it on or off), and from 150 it draws only the rows in view, so thousands open at once; a calendar's heading, in `Ui.calendar` and `Ui.datePicker`, has lists to jump to a month and a year; and a `Ui.textarea` with `autoGrow` grows and shrinks with its text, from its `rows` up to its `maxRows` (or a `max-block-size` you set), then scrolls. `Ui.otp` draws a box per character over one unseen input, as shadcn's InputOTP does, so paste, autofill from SMS and forms work as on any input: give it `value` and `onInput` to keep the code in the Model. These are the behaviours a Model can't hold, so the Page's generated browser entry wires them; `defineUi()` does it on a Datastar page.

```ts
Ui.field(h).children(
	Ui.label(h, { for: "plan" }).children("Plan"),
	Ui.select(h, { id: "plan", name: "plan", options: plans }),
),
Ui.select(h, { name: "priority", options: priorities }).attr("aria-label", "Priority"),
```

**Dates and times.** `Ui.calendar` and `Ui.datePicker` pick a day; `Ui.rangeCalendar` and `Ui.dateRangePicker` pick a range, as shadcn's date range picker does: the first press is its first day, the range follows the pointer or the arrow keys, and the second press ends it, in either order (Escape lets go of the first). The range picker is a button that shows the range and opens two months side by side; give it `startName` and `endName` and a form sends both ends as `YYYY-MM-DD`. `Ui.timePicker` takes a time a part at a time, hour, minute and AM/PM each in its own box: digits fill a box and move to the next, the arrow keys step it, and its clock button lists times to pick from. `stepMinutes` sets the step for both, and `seconds` adds a box; put it next to a date picker for a date and a time. `Ui.dateField` takes a day the same way, in the `locale`'s order, for a date someone knows by heart such as a birthday; `time: true` takes a time too. Neither is the browser's own date or time input, so they look the same everywhere; each keeps its value, `HH:mm` or `YYYY-MM-DD`, in a hidden field a form sends, and calls `onInput` once every box is filled.

```ts
Ui.field(h).children(
	Ui.label(h, { for: "stay" }).children("Stay"),
	Ui.dateRangePicker(h, {
		open: model.stayOpen,
		label: "Stay",
		value: model.stay,
		month: model.stayMonth,
		today: model.today,
		startName: "from",
		endName: "to",
		onPick: (range) => Message.PickedStay({ range }),
		onMonth: (month) => Message.ShowedStayMonth({ month }),
		onOpenChange: (open) => Message.ToggledStay({ open }),
	}),
),
Ui.timePicker(h, { id: "at", name: "at", value: "09:30", stepMinutes: 15 }),
```

**Fields.** `Ui.password` has a button that shows and hides what's typed, `Ui.search` a button that clears it, and `Ui.numberField` a minus and a plus that step between `min` and `max`; each takes `value` and `onInput`. `Ui.checkboxGroup` picks several of its `options`, and `all` adds a box above them that picks all or none, with a dash while only some are picked. `Ui.tagsInput` takes tags typed into one field: Enter or a comma adds one, Backspace in the empty field takes the last back, and each tag's × takes it out. Its `suggestions` are offered as you type, and with `only` it takes nothing else, a multi-select you type into. Keep its tags and the text not yet added in the Model:

```ts
Ui.tagsInput(h, {
	name: "labels",
	state: model.labels, // { value: ["urgent"], draft: "" }
	suggestions: ["home", "urgent", "work"],
	onChange: (labels) => Message.Labelled({ labels }),
}),
Ui.dropzone(h, {
	accept: ".pdf,image/*",
	multiple: true,
	description: "PDF or images, up to 10 MB each",
	onFiles: (files) => Message.Dropped({ files }),
}),
Ui.attachmentGroup(h).children(
	...model.uploads.map((file) =>
		Ui.attachment(h, { name: file.name, size: file.size, state: file.state, progress: file.progress }),
	),
),
```

`Ui.dropzone` takes files dropped on it or picked with its button, only those its `accept` names, and one unless `multiple`. `onFiles` hands them to the Page, to list them say; keep only their names and sizes in the Model. A Command can't upload them: its payload goes as JSON, which has no room for a `File`. Post a form to an [Endpoint](2-routes.md#input) instead, whose `body` reads each file as an `Upload`. Without `onFiles`, a dropzone is a label around a file input with its `name`, so a `multipart/form-data` form sends the files picked with its button, with no script. A file dropped on it is taken only with `onFiles`, though, or on a Datastar page, whose `defineUi()` puts it in the input. With `onFiles` the dropzone empties its input once read, so a form sends nothing.

```ts
h.form
	.attr("method", "post")
	.attr("enctype", "multipart/form-data")
	.attr("action", `/todos/${todo.id}/attachments`)
	.children(
		Ui.dropzone(h, { name: "file", required: true, description: "Up to 10 MB" }),
		Ui.button(h, { type: "submit" }).children("Upload"),
	),
```

```ts [app/routes/todos/[id]/attachments.ts]
import { Effect, Schema } from "effect";
import { Endpoint, redirect, Upload } from "spacefn";

import { attach } from "#modules/todos/todos.ts";

export default Endpoint.post({
	access: "authenticated",
	params: { id: Schema.FiniteFromString },
	body: Schema.Struct({ file: Upload }),
}).handle(({ params, body }) =>
	Effect.as(attach(params.id, body.file), redirect(`/todos/${params.id}`)),
);
```

`Ui.attachment` shows a file: its size, `Uploading… 62%` with a bar while `state` is `"uploading"`, or its `error`; a `preview` URL takes the place of the icon, and buttons given as children, such as one that takes it out, sit at its end.

**Data display.** `Ui.stat` is a dashboard's key figure: its `label`, `value`, the `change` in percent (green for a rise, red for a fall, the other way round with `invert` for something like churn) and a sparkline of its `trend`. Put several in `Ui.statGroup`, which wraps them onto rows as the page narrows; `Ui.sparkline` draws one on its own, in a table cell say. `Ui.meter` shows a measurement in a known range, such as storage or a plan's quota, with the ARIA of Effect UI's `Meter`; it turns amber from `warn` and red from `danger`. `Ui.descriptionList` lays out a record's facts, terms beside their details, or above them on a narrow screen. `Ui.timeline` lists events with a marker each, an icon and a `tone` if given, and `Ui.status` is a coloured dot beside a word, with a ripple when it `pulse`s. `Ui.avatarGroup` overlaps users' pictures and counts those past `max`, `Ui.copyButton` copies its `value` and shows a tick, `Ui.qrCode` draws its `value` as a QR code (an SVG, dark on light in either scheme: the `otpauth://` link from `Totp.uri` for two-factor setup, say), and `Ui.relativeTime` says `3 hours ago` with the full date on hover; the Kit's script keeps it current each minute.

```ts
Ui.statGroup(h).children(
	Ui.stat(h, { label: "Revenue", value: "$48,210", change: 12.5, changeLabel: "vs last month", trend: model.revenue }),
	Ui.stat(h, { label: "Churn", value: "2.1%", change: -0.4, invert: true }),
),
Ui.meter(h, { label: "Storage", value: 12.4, max: 16, valueText: "12.4 of 16 GB", warn: 12, danger: 15 }),
Ui.descriptionList(h, {
	items: [
		{ term: "Status", detail: Ui.status(h, { tone: "success" }).children("Paid") },
		{ term: "Placed", detail: Ui.relativeTime(h, { date: order.placedAt }) },
	],
}),
Ui.timeline(h, {
	label: "Order history",
	items: [
		{ title: "Delivered", at: order.deliveredAt, icon: "check", tone: "success" },
		{ title: "Order placed", description: "By Ada Lovelace", at: order.placedAt },
	],
}),
```

**Charts.** `Ui.chart` draws bars, lines or areas over `categories`, one colour per series from the theme's `--chart-1` to `--chart-5`. Bars of several series stand side by side, or on each other with `stacked`. `Ui.pieChart` shows parts of a whole as `slices`, with the total in the middle of a `donut` or your own `center`. `Ui.radialChart` fills a ring per item to its share of `max` (or the item's own `max`), and draws half rings with `gauge`, the first item's value in the middle. Hovering a category, slice or ring shows its values in a tooltip, and pressing a legend key hides its series, except for slices and stacked bars, whose shares would no longer add up. The same numbers sit in a table only screen readers see.

```ts
Ui.chart(h, {
	type: "bar",
	stacked: true,
	label: "Sales by channel",
	categories: ["Q1", "Q2", "Q3", "Q4"],
	series: [
		{ name: "Online", values: model.online },
		{ name: "Retail", values: model.retail },
	],
	format: (n) => `$${n}k`,
}),
Ui.pieChart(h, { label: "Visitors by browser", donut: true, slices: model.browsers }),
Ui.radialChart(h, {
	label: "Uptime",
	gauge: true,
	max: 100,
	items: [{ name: "Uptime", value: 99.2 }],
	format: (n) => `${n}%`,
}),
```

**Sortable lists and boards.** `Ui.sortableList` lets its items be dragged into a new order, or moved with the keys: Space picks up the focused item, the arrows move it, Space drops it and Escape puts it back, and a screen reader hears each step. With `handle`, each item has a grip to drag it by, so the rest of it stays free for buttons and text; without one, the whole item is dragged. `onReorder` gets the ids in their new order. `Ui.kanban` is a board of columns: its cards move within a column and, with Left and Right or a drag, across columns. Each column's header shows its count and an `add` slot, such as a button for a new card. `onMove` gets `{ id, from, to, index }`, with the column ids and the card's place in its new column. Neither keeps an order of its own: draw it from the Model, as the update sets it.

```ts
Ui.sortableList(h, {
	label: "Priorities",
	handle: true,
	items: model.priorities.map((p) => ({ id: p.id, content: p.title, label: p.title })),
	onReorder: (ids) => Reordered({ ids }),
}),
Ui.kanban(h, {
	label: "Tasks",
	columns: STAGES.map((stage) => ({
		id: stage.id,
		title: stage.title,
		cards: model.tasks.filter((t) => t.stage === stage.id).map((t) => ({ id: t.id, content: t.title })),
		add: Ui.button(h, { variant: "ghost", size: "sm" }).on("click", AddTask({ stage: stage.id })).children("Add"),
	})),
	onMove: (move) => Moved(move),
}),
```

**Moving a tree's items.** With `onMove`, `Ui.tree` lets an item be dragged before, after or into another: the top and bottom of a label draw a line for before and after, its middle a ring for into. By keyboard, Space picks up the focused item, Up and Down step through the places it can go, Space drops it and Escape cancels. `onMove` gets `{ id, parent, index }`: the item's `id` (its `href` or label without one), the id of the item it's now under, `null` at the top level, and its place among that item's children. Like the lists, the tree draws what the Model holds, so the update moves the item.

```ts
Ui.tree(h, {
	label: "Pages",
	items: model.pages,
	onMove: ({ id, parent, index }) => Moved({ id, parent, index }),
}),
```

**Chat.** `Ui.message` is one message: the sender's `avatar`, their `author` name, when it was sent (`at`, said like `5 minutes ago`, or a `time` of your own) and its `body`, with `actions` that show on hover. `side: "own"` puts the reader's own messages at the other end. `Ui.bubble` is a bubble of text, on a `side` and in a `tone` if given, and `Ui.bubbleGroup` holds a sender's run of them, their touching corners tightened. `Ui.marker` divides the days, or with `variant: "note"` says something happened, like someone joining. Put them in `Ui.messageScroller`, a scrolling log you give a height in your CSS: it opens at the newest message and keeps to it as new ones come, unless the reader has scrolled up. Then it keeps their place and shows a button to jump back down, with a count of the messages that came in. `onLoadOlder` adds a button at the top, `loading` while you fetch, and the reader's place is kept as older messages come in above. `Ui.composer` is the form to write in: a field that grows with the text, `attach` buttons before it and a send button. Enter sends and Shift+Enter starts a new line; `onSend` gets the text trimmed, never an empty one, so keep the field's `value` in the Model and empty it then.

```ts
Ui.messageScroller(h, {
	label: "Chat with Ada",
	loading: model.loadingOlder,
	onLoadOlder: () => Message.LoadedOlder(),
}).children(
	Ui.marker(h).children("Today"),
	...model.messages.map((m) =>
		Ui.message(h, {
			author: m.author,
			avatar: { fallback: m.initials },
			at: m.sentAt,
			side: m.mine ? "own" : "other",
			body: Ui.bubble(h, { side: m.mine ? "own" : "other" }).children(m.text),
		}),
	),
),
Ui.composer(h, {
	value: model.draft,
	onInput: (draft) => Message.Typed({ draft }),
	onSend: (text) => Message.Sent({ text }),
}),
```

On a Datastar page, the older button fires `loadolder` on the scroller (`data-on:loadolder`), and the composer is a form, so `data-on:submit` sends it.

**Feedback and pages.** `Ui.banner` is a full-width bar across the top of a page, its message the children: a `tone` (`info`, `success`, `warning`, `destructive` or `neutral`) with its icon, an `action` such as a button, and a dismiss button when it's `dismissible`. The Kit's script hides it on a press; a Page hears `onDismiss`, a Datastar page the `bannerdismiss` event. `Ui.notifications` is a bell with the unread count that opens a panel of `items`, each a `title`, `body`, `avatar` or `icon` and a relative time, unread ones dotted; a click marks one read and `Mark all read` marks the rest. A Page keeps what's read in its Model through `onRead(id)` and `onReadAll()`; on a Datastar page the Kit's script marks them and fires `notificationread` with `evt.detail.id` and `notificationsread` with `evt.detail.ids`. `Ui.errorPage` fills a page for a `status`, with words of its own for 404, 403 and 500 that `title` and `message` replace, and its `actions` underneath. `Ui.login` and `Ui.signup` are sign-in and sign-up cards built from the Kit's fields, posting `email`, `password` and `remember`, or `name`, `email`, `password`, `password_confirmation` (with `confirm`) and `terms` (with `terms`). They're markup only: `providers` takes social sign-in buttons, `footer` a link to the other card, `error` says why the last try failed and `email` fills it in again; the App checks the password. `password: false` leaves out the password, `Remember me` and `Forgot password?`, for a card that emails a sign-in link; `sent` then shows `Check your email…`, or words of your own, in place of the form, and `sending` turns the button off. On a Page, `onSubmit` hears the form as `{ email, password, remember }` instead of posting it, and `value` with `onEmail` keep the email in the Model.

```ts
Ui.banner(h, { tone: "warning", dismissible: true, onDismiss: () => HideTrialBanner() }).children(
	"Your trial ends in 3 days.",
),
Ui.notifications(h, {
	id: "inbox",
	items: model.notifications,
	onRead: (id) => MarkRead({ id }),
	onReadAll: () => MarkAllRead(),
}),
Ui.errorPage(h, { status: 404, actions: Ui.buttonLink(h, { href: "/" }).children("Go home") }),
Ui.login(h, { action: "/login", forgotHref: "/forgot", error: model.error, email: model.email }),
Ui.login(h, {
	password: false,
	value: model.email,
	onEmail: (email) => EmailChanged({ email }),
	onSubmit: ({ email }) => SendLink({ email }),
	sending: model.sending,
	sent: model.sent,
}),
```

**Layout and navigation.** `Ui.pageHeader` tops a Page: its `title` as the Page's `h1`, a `description` under it, `breadcrumbs` above and `actions` at its end; children go under it, such as `Ui.pageTabs`. `Ui.toolbar` is the bar over a table or list, its `filters` at the start and its `actions` pushed to the end, wrapping as it narrows; children take a row of their own under it, such as the active filters. `Ui.stepper` lists a flow's `steps`, those before `current` done with a tick and those after it upcoming, side by side or, with `orientation: "vertical"`, one under another; a step's own `state` wins. `Ui.switcher` is a workspace or team switcher: a button showing the one in use that opens the Kit's own menu of the `items`, each with its initials, a `description` and an `href` to go to if given. Picking one checks it, shows it on the button and sets the hidden input named `name`, which fires `input` and `change`; on a Page, `onSelect` sees the value. `Ui.splitView` puts `start` and `end` panes side by side, or one above the other with `direction: "vertical"`, the first taking `size` percent; drag the line, or focus it and move it with the arrow keys, Home and End. The Kit's script runs the switcher and the split view on both a Page and a Datastar page. `Ui.stack` lays children one under another and `Ui.cluster` side by side, wrapping, both a `gap` apart in the theme's spacing steps. Tabs and page tabs take a `count` per tab, drawn as a badge after its label.

```ts
Ui.pageHeader(h, {
	title: "Orders",
	description: "Every order across your stores.",
	breadcrumbs: Ui.breadcrumb(h, { items: [{ label: "Home", href: "/" }, { label: "Orders" }] }),
	actions: Ui.button(h).children("New order"),
}).children(
	Ui.pageTabs(h, { items: [{ href: "/orders", label: "Open", count: model.open, current: true }] }),
),
Ui.toolbar(h, { label: "Filter orders", filters: search, actions: exportButton }),
Ui.stepper(h, { steps: [{ title: "Cart" }, { title: "Shipping" }, { title: "Payment" }], current: 1 }),
Ui.switcher(h, {
	id: "workspace",
	label: "Workspace",
	value: model.workspace,
	items: [{ value: "acme", label: "Acme Inc.", description: "Pro" }, { value: "beta", label: "Beta Labs" }],
	onSelect: (workspace) => Message.Switch({ workspace }),
}),
Ui.splitView(h, { start: list, end: detail, size: 35, label: "Resize the list" }),
```

Every part is drawn by the Kit, so it looks the same in Chrome, Firefox and Safari and follows the theme: number spinners, search clear buttons and the textarea grip are gone (a textarea without `autoGrow` stays `rows` high and scrolls), the file button and autofilled fields take the theme's colours, and scrollbars are thin and themed. A control you write yourself, like an `<input type="date">`, stays the browser's.

**Icons.** `Ui.icon(h, "package")` draws a Lucide icon. The name is typed, so a typo is a type error. Only the icons your source names are served, in one sprite at `/__space/icons.svg`. The whole project is read (`app/`, `lib/`, `modules/` and the rest, but not `node_modules`, `dist` or dot folders), so an icon in a shared layout in `lib/` shows too.

## In a Datastar page

`spacefn/ui/html` has the same components as `html` helpers. Each takes its options and any extra attributes, then its children:

```ts
import { button, card, cardContent } from "spacefn/ui/html";

card(
	{},
	cardContent({}, button({ variant: "outline", "data-on:click": "@post('/cancel')" }, "Cancel")),
);
```

The few components that need a script in the browser (menus, context menus, toggle groups, tabs, resizable panels, drawers, the calendars, the date pickers, the combobox, the time list, the field buttons, checkbox groups, tags inputs, dropzones, copy buttons, relative times, the charts' tooltips and legends, sortable lists and boards, message scrollers and composers, banners and the notification centre) get it from `defineUi()`. The pickers hold their value in a field a form sends:

```ts
datePicker({ id: "ship", name: "ship", value: "2026-12-24", label: "Ship on" });
combobox({ id: "country", name: "country", items: [{ value: "mm", label: "Myanmar" }] });
calendar({ name: "day", min: "2026-01-01" });
notifications({
	id: "inbox",
	items,
	"data-on:notificationread": "@post(`/notifications/${evt.detail.id}/read`)",
	"data-on:notificationsread": "@post('/notifications/read')",
});
dateRangePicker({ id: "stay", startName: "from", endName: "to", label: "Stay" });
rangeCalendar({ startName: "out", endName: "back", months: 2 });
timePicker({ name: "at", value: "09:30", stepMinutes: 15 });
tagsInput({ id: "labels", name: "labels", value: ["urgent"], suggestions: ["gift", "wholesale"] });
dropzone({ name: "invoices", accept: ".pdf,image/*", multiple: true });
sortableList({ name: "order", items: [{ id: "a", content: "Alpha" }, { id: "b", content: "Beta" }] });
```

Typing in a combobox filters its items, and from 150 matches it draws only the rows in view, like `Ui.select`. A date picker's field takes a date written loosely, like `24 Dec 2026`, `dec 2026` or `12/24/2026` in the browser's order: its calendar opens and follows as you type, and on leaving the field the date is written back as `YYYY-MM-DD`, the form every picker holds. A pick fires `input` and `change` on the field (both of a range's fields, once its second day is picked), so `data-bind` sees it. A tags input sends a hidden field per tag under its `name`, and fires `input` and `change` on its group as tags come and go; a dropzone puts the files dropped on it in its file input, as picking them does, and fires the same two. A sortable list keeps its ids in order, joined with commas, in a hidden field under its `name`, and fires `reorder` with `{ id, from, to, order }`; a board fires `move` with `{ id, from, to, index }`, so `data-on:move` can post it. Call `defineUi()` once from the page's script:

```ts
import { defineUi } from "spacefn/ui/client";

defineUi();
```

It loads only the polyfills the browser lacks, and it handles markup that Datastar morphs in. A test checks that both renderers draw the same markup.

## Blocks

Three blocks cover the most common screens.

**`Ui.form`** draws a form from a Command's payload: a control per field from its schema, a label and its error. The Page keeps `Form.of(Command)`'s state in its Model, as with a hand-made form ([Frontend](4-frontend.md)).

```ts
Ui.form(h, SignUpForm, {
	state: model.form,
	onChange: (field, value) => Message.Changed({ field, value }),
	onBlur: (field) => Message.Left({ field }),
	onSubmit: Message.Submitted(),
	submit: "Create account",
	fields: { password: { label: "Password, 12 characters or more", autocomplete: "new-password" } },
});
```

**`Ui.Table.view`** draws a Query's rows. Sorting, filtering and paging are messages to the Page, which puts them in the Query's args, so the server does them. The Page keeps `Ui.Table.state` in its Model. Give the Query `payload: Ui.Table.payload` and `success: Ui.Table.page(Row)`; `Ui.Table.offset(state, size)` gives its handler the rows to skip.

```ts
queries: { todos: { query: ListTodos, args: ({ model }) => model.table } },
view: (h, model) =>
	Ui.Table.view(h, h.queries.todos, {
		columns: {
			title: { header: "Title", sortable: true },
			done: (todo) => Ui.badge(h).children(todo.done ? "Done" : "Open"),
		},
		state: model.table,
		onChange: (table) => Message.Table({ table }),
	}),
```

It has what a dashboard's tables need, each turned on by an option:

- **`select`** puts a checkbox on each row and one in the header for the page, keyed by `key` (a row's `id` by default). Picked rows show a bar with their count, your `actions` and a Clear button.
- **`actions`** draws each row's own buttons, such as a "Remove", in a last column that isn't one of the row's keys.
- **`rowActions`** gives each row a "…" menu of actions, each with a `label`, the message it sends, and optionally an `icon`, `variant: "destructive"`, `disabled` or `separated`.
- **`facets`** adds a filter button per column, with a menu of its values and their counts. The picked values go to the server in the args' `filters`, by column key, and a Reset button clears them and the search.
- **`hidden`** and **`onHide`** add a Columns menu that hides and shows columns; a column with `hideable: false` stays.
- **`density`** (`"compact"`, `"default"` or `"comfortable"`) sets the rows' height, and **`height`** makes the table scroll under a header that stays put. A column with `sticky: true` stays in view as it scrolls sideways.

```ts
Ui.Table.view(h, h.queries.orders, {
	columns: { number: { header: "Order", sticky: true }, customer: "Customer", status: "Status" },
	state: model.table,
	onChange: (table) => Message.Table({ table }),
	facets: { status: { label: "Status", options: [{ value: "paid", label: "Paid", count: 12 }] } },
	select: {
		selected: model.picked,
		onSelect: (keys) => Message.Picked({ keys }),
		actions: (keys) => Ui.button(h, { size: "sm" }).on("click", Message.Delete({ keys })).children("Delete"),
	},
	rowActions: (order) => [{ label: "Refund", onSelect: Message.Refund({ id: order.id }) }],
	hidden: model.hidden,
	onHide: (hidden) => Message.Hid({ hidden }),
	density: "compact",
	height: "32rem",
});
```

A Datastar page builds the same table from `tableBlock`, `tableToolbar`, `tableFacet`, `tableColumns`, `tableBulk`, `tableSelectCell`, `tableSelect` and `tableRowActions`, with a `dropdown` beside each menu button; `menuItem({ checked })` is an item that ticks. `defineUi()` keeps the header box, each row's `aria-selected` and the bulk bar's count in step with the boxes, so a form sends the picked rows as the boxes' `name`.

**`Ui.Shell.view`** is the App's frame: a sidebar of its Pages, breadcrumbs, a ⌘K palette, the theme toggle, an account menu and toasts. Its state lives in the Page's Model too:

```ts
model: Schema.Struct({ shell: Ui.Shell.state }),
init: () => ({ shell: Ui.Shell.init }),
update: {
	Shell: ($, { shell }) => Ui.Shell.update($.model.shell, shell, $.evolve({ shell: () => shell })),
},
subscriptions: ($) => [Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell }))],
view: (h, model) =>
	Ui.Shell.view(h, {
		app: "Todos",
		nav: [{ label: "Todos", href: "/", icon: "list-todo" }],
		current: "/",
		state: model.shell,
		onChange: (shell) => Message.Shell({ shell }),
	}).children(page),
```

Toasts come from the Model as well: pass `toasts` and `onDismiss`, and spread `Ui.Shell.expire` into `subscriptions` so each closes on its own after 5 seconds. A toast's `duration` (milliseconds) changes that, and `0` keeps it until it's dismissed:

```ts
subscriptions: ($) => [
	Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell })),
	...Ui.Shell.expire($.model.toasts, (id) => Message.Dismissed({ id })),
],
view: (h, model) =>
	Ui.Shell.view(h, {
		// ...as above
		toasts: model.toasts, // [{ id: "1", title: "Saved", variant: "success" }]
		onDismiss: (id) => Message.Dismissed({ id }),
	}).children(page),
```

A link's `children` nest under it in the sidebar, for a tree of pages: those around the current Page are open, and a chevron beside each shows or hides the rest, kept in `shell.toggled`. `sidebar` adds anything else under the links, such as a `Ui.tree` whose items have actions of their own:

```ts
nav: [
	{ label: "Docs", href: "/docs", icon: "book", children: [{ label: "Setup", href: "/docs/setup" }] },
],
sidebar: Ui.tree(h, { items: model.drafts }),
```

`rail` adds a narrow bar of icons at the start edge, for the App's sections, before the sidebar. With `nav` too, the sidebar lists the current section's Pages beside it; leave `nav` out for a rail alone. The section holding the current Page is marked, and the palette finds the sections as well. On a phone, where the sidebar is a sheet, the rail is a bar of tabs along the bottom:

```ts
rail: [
	{ label: "Mail", href: "/mail", icon: "mail" },
	{ label: "Calendar", href: "/calendar", icon: "calendar" },
],
nav: [{ label: "Inbox", href: "/mail/inbox" }], // the current section's Pages; leave it out for a rail alone
```

The section whose `href` is the longest prefix of `current` is marked, so `/w/acme` doesn't win over `/w/acme/mail`. `match` lists more hrefs whose Pages are a section's own, and `current: true` or `false` decides it outright:

```ts
rail: [
	{ label: "Pages", href: "/w/acme", icon: "file-text" },
	{ label: "Issues", href: "/w/acme/projects", icon: "circle-dot", match: ["/w/acme/issues"] },
],
```

`actions` adds the App's own controls to the top bar, before the theme toggle, such as `Ui.notifications`. With a rail, `accountAt: "rail"` moves the account menu from the top bar to the rail's foot, its trigger the user's avatar and its top their name and email; `railFooter` puts more there, above it:

```ts
actions: Ui.notifications(h, { /* ...the items */ }),
accountAt: "rail",
railFooter: h.a.attrs({ href: "/help" }).children("Help"),
```

`Ui.rail` takes the same `footer` of its own, and `Ui.menu` an avatar for its `trigger` (`{ avatar: { fallback: "AL" }, label: "Account" }`) and a `header` above its items.

`logo` puts the App's mark, an image's URL, beside its name at the top of the sidebar, and `header` adds anything under it, such as a switcher of the user's workspaces:

```ts
logo: "/logo.svg",
header: Ui.switcher(h, { /* ...the workspaces */ }),
```

The palette finds the `nav` links, nested ones too, by their label, group and `keywords`. To list the App's own search hits under them, run a Query on `shell.query` and pass its hits as `results`, each a `label`, `href` and optional `icon` and `hint`; `loading` says it's running. The arrow keys and Enter range over the Pages and the results together:

```ts
Ui.Shell.view(h, {
	// ...as above
	results: AsyncResult.getOrElse(h.queries.search, () => []), // [{ label: "Fix login", href: "/issues/12", hint: "Issue" }]
	loading: AsyncResult.isWaiting(h.queries.search),
}).children(page),
```

The `examples/mini-shopify` app uses all three: `Ui.form` on its home, `Ui.Table.view` on a shop, and `Ui.Shell.view` around both. `Ui.Shell.update` also runs the theme toggle's `ApplyScheme`, a Command the Kit declares, which pins the scheme in the browser. The Kit's Command names are reserved: an App's `Command.make("ApplyScheme", ...)` is a type error.

## The showcase

`space dev` serves every Kit component at `/__space/ui`, drawn with your `theme.css`, and links it from `/__space`. Open it while you edit the Theme.

The sidebar groups the components into sections (foundations, forms, data, overlays and so on); the box above it filters them by name or helper, such as `combobox`. Each card names the `spacefn/ui/html` helpers it uses. The toggle in the top bar switches between light and dark.

**Customize** docks the theme panel beside the page, so every change shows on the components as you make it. Pick a colour for main buttons and links, a background tone, how round the corners are, and fonts already on your readers' devices. Each of colour, tone and corners also has **Custom**, which opens sliders (hue, colourfulness and lightness; hue and tint; roundness) for a value no preset offers; dark mode follows on its own. **Fine-tune colours** lists every colour token by what it paints; click one to change it with lightness, colourfulness and hue sliders or any CSS colour. Light and dark have their own colours, and fine-tuning changes the one **Preview** shows. **Save** writes the changed tokens into your `theme.css`, replacing each one's declaration in its first `:root` block or adding it there, and leaves comments and other rules alone. It makes the file if your App has none. **Copy CSS** puts the changes on the clipboard instead, and **Discard** puts the page back as it was. Only the showcase page itself can save: the dev server refuses requests from other origins and values that aren't plain token values.
