---
icon: palette
---

# Kit

The Kit is spacefn's set of UI components: buttons, fields, dialogs, menus, tables, charts, a sidebar and the rest, in shadcn's look. It is one stylesheet and two ways to draw the same markup: Effect UI builders for Pages, and `html` helpers for Datastar pages. Each App's `theme.css` makes it look like its own.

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

The scheme follows the system until someone picks one with the theme toggle; the choice is kept in `localStorage`. Put `themeScript()` in the page's head to apply it before the first paint.

## In a Page

`Ui` from `spacefn/ui/kit` draws each component on the Page's `h` and returns the builder, so you keep chaining `.attr`, `.on` and `.children`:

```ts
import { Ui } from "spacefn/ui/kit";

view: (h, model) =>
	Ui.card(h).children(
		Ui.cardHeader(h).children(Ui.cardTitle(h).children("Products")),
		Ui.cardContent(h).children(
			Ui.button(h, { variant: "outline" }).on("click", Message.Cancelled()).children("Cancel"),
		),
	),
```

Components that open and close, like a dialog, a menu or a combobox, keep whether they're open in the Page's Model: they take the state and send the new one in a message, as the rest of the Page does.

A dialog, alert dialog, sheet or drawer is a native `<dialog>`: a button carrying `Ui.openDialog(id)` opens it and one carrying `Ui.closeDialog(id)` closes it, with no Model state. `Ui.contextMenu(h, { open, items, area, onOpenChange, onPick })` opens a menu at the pointer on a right-click or a long press over `area`, and keeps `open` in the Model as `Ui.menu` does.

A drawer also closes when dragged down by its handle or header. `Ui.resizable` holds `Ui.resizablePanel`s, each with an optional `size` share, and a `Ui.resizableHandle` between each two: drag it, or focus it and use the arrow keys, Home and End, to share the space. `Ui.select` keeps a `<select>`, so `.on("change", ...)` and forms see a plain one, but it opens the Kit's own list in place of the browser's picker. From ten options the list has a search field (`searchable` turns it on or off), and from 150 it draws only the rows in view, so thousands open at once; a calendar's heading, in `Ui.calendar` and `Ui.datePicker`, has lists to jump to a month and a year; and a `Ui.textarea` with `autoGrow` grows and shrinks with its text, from its `rows` up to its `maxRows` (or a `max-block-size` you set), then scrolls. `Ui.otp` draws a box per character over one unseen input, as shadcn's InputOTP does, so paste, autofill from SMS and forms work as on any input: give it `value` and `onInput` to keep the code in the Model. These are the behaviours a Model can't hold, so the Page's generated browser entry wires them; `defineUi()` does it on a Datastar page.

**Dates and times.** `Ui.calendar` and `Ui.datePicker` pick a day; `Ui.rangeCalendar` and `Ui.dateRangePicker` pick a range, as shadcn's date range picker does: the first press is its first day, the range follows the pointer or the arrow keys, and the second press ends it, in either order (Escape lets go of the first). The range picker is a button that shows the range and opens two months side by side; give it `startName` and `endName` and a form sends both ends as `YYYY-MM-DD`. `Ui.timePicker` is the browser's `<input type="time">` in the Kit's look, with `stepMinutes` (or `seconds`) for its step; put it next to a date picker for a date and a time:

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
Ui.timePicker(h, { name: "at", value: "09:30", stepMinutes: 15 }),
```

Every part is drawn by the Kit, so it looks the same in Chrome, Firefox and Safari and follows the theme: number spinners, search clear buttons and the textarea grip are gone (a textarea without `autoGrow` stays `rows` high and scrolls), the file button and autofilled fields take the theme's colours, and scrollbars are thin and themed. A control you write yourself, like an `<input type="date">`, stays the browser's.

**Icons.** `Ui.icon(h, "package")` draws a Lucide icon. The name is typed, so a typo is a type error. Only the icons your `app/` source names are served, in one sprite at `/__space/icons.svg`.

## In a Datastar page

`spacefn/ui/html` has the same components as `html` helpers. Each takes its options and any extra attributes, then its children:

```ts
import { button, card, cardContent } from "spacefn/ui/html";

card(
	{},
	cardContent({}, button({ variant: "outline", "data-on:click": "@post('/cancel')" }, "Cancel")),
);
```

The few components that need a script in the browser (menus, context menus, toggle groups, tabs, resizable panels, drawers, the calendars, the date pickers and the combobox) get it from `defineUi()`. The pickers hold their value in a field a form sends:

```ts
datePicker({ id: "ship", name: "ship", value: "2026-12-24", label: "Ship on" });
combobox({ id: "country", name: "country", items: [{ value: "mm", label: "Myanmar" }] });
calendar({ name: "day", min: "2026-01-01" });
dateRangePicker({ id: "stay", startName: "from", endName: "to", label: "Stay" });
rangeCalendar({ startName: "out", endName: "back", months: 2 });
timePicker({ name: "at", value: "09:30", stepMinutes: 15 });
```

Typing in a combobox filters its items, and from 150 matches it draws only the rows in view, like `Ui.select`. A date picker's field takes a date written loosely, like `24 Dec 2026`, `dec 2026` or `12/24/2026` in the browser's order: its calendar opens and follows as you type, and on leaving the field the date is written back as `YYYY-MM-DD`, the form every picker holds. A pick fires `input` and `change` on the field (both of a range's fields, once its second day is picked), so `data-bind` sees it. Call `defineUi()` once from the page's script:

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

**`Ui.table`** draws a Query's rows. Sorting, filtering and paging are messages to the Page, which puts them in the Query's args, so the server does them. Give the Query `payload: Ui.Table.payload` and `success: Ui.Table.page(Row)`; `Ui.Table.offset(args, size)` gives its handler the rows to skip.

```ts
queries: { shops: { query: ListShops, args: ({ model }) => model.table } },
view: (h, model) =>
	Ui.table(h, h.queries.shops, {
		columns: { name: { header: "Name", sortable: true }, plan: (shop) => Ui.badge(h).children(shop.plan) },
		state: model.table,
		onChange: (table) => Message.Table({ table }),
	}),
```

It has what a dashboard's tables need, each turned on by an option:

- **`select`** puts a checkbox on each row and one in the header for the page, keyed by `key` (a row's `id` by default). Picked rows show a bar with their count, your `actions` and a Clear button.
- **`rowActions`** gives each row a "…" menu of actions, each with a `label`, the message it sends, and optionally an `icon`, `variant: "destructive"`, `disabled` or `separated`.
- **`facets`** adds a filter button per column, with a menu of its values and their counts. The picked values go to the server in the args' `filters`, by column key, and a Reset button clears them and the search.
- **`hidden`** and **`onHide`** add a Columns menu that hides and shows columns; a column with `hideable: false` stays.
- **`density`** (`"compact"`, `"default"` or `"comfortable"`) sets the rows' height, and **`height`** makes the table scroll under a header that stays put. A column with `sticky: true` stays in view as it scrolls sideways.

```ts
Ui.table(h, h.queries.orders, {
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

**`Ui.shell`** is the App's frame: a sidebar of its Pages, breadcrumbs, a ⌘K palette, the theme toggle, an account menu and toasts. Its state lives in the Page's Model too:

```ts
model: Schema.Struct({ shell: Ui.ShellState }),
init: () => ({ shell: Ui.Shell.init }),
update: {
	Shell: ($, { shell }) => Ui.Shell.update($.model.shell, shell, $.evolve({ shell: () => shell })),
},
subscriptions: ($) => [Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell }))],
view: (h, model) =>
	Ui.shell(h, {
		app: "Mini Shopify",
		nav: [{ label: "Shops", href: "/", icon: "store" }],
		current: "/",
		state: model.shell,
		onChange: (shell) => Message.Shell({ shell }),
	}).children(page),
```

`examples/mini-shopify` uses all three: `Ui.form` on its home, `Ui.table` on a shop, and `Ui.shell` around both. `Ui.Shell.update` also runs the theme toggle's `ApplyScheme`, which pins the scheme in the browser.

## The showcase

`space dev` serves every Kit component at `/ui`, drawn with your `theme.css`. Open it while you edit the Theme.
