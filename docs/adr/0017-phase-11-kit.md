# Phase 11 settles the Kit this way

Phase 11 of the v0.12.0 spec added the Kit: `spacefn/ui/kit.css`, the Effect UI builders in `spacefn/ui/kit`, the `html` helpers in `spacefn/ui/html` with `defineUi()`, the blocks `Ui.form`, `Ui.table` and `Ui.shell`, typed Lucide icons, the `/ui` showcase, `space make:theme`, and mini-shopify's dashboard. ADR 0014 is the one markup contract both renderers follow. The spec left some choices open. This records how each went. It is 0017 because 0015 and 0016 were taken by phases 10 and 9.

## Theme

- The default tokens are shadcn's neutral, each colour a `light-dark()` pair. Nothing comes from another kit's theme, tokens, colours or fonts.
- Each App owns `app/theme.css` (`app/<app>/theme.css` in a Stack). `space make:theme --from <url>` overwrites the whole file from a tweakcn theme; it does not merge.
- An App wires the Kit with `@import`s in its `site.css`: the Kit, then `theme.css`, then its own CSS. Nothing is injected for it, so the order is visible and the App can drop any of it.
- The theme toggle pins the scheme with `<meta name="color-scheme">` and keeps it in `localStorage`; `themeScript()` applies it before the first paint. The toggle itself starts at "system" after a reload, since the Page's Model doesn't read `localStorage`.

## Two renderers

- Both draw from one node model. The parity test compares their markup exactly for components with no behaviour, and by structure (tags, classes, ARIA roles) for headless ones, whose ids and open state differ between renderers.
- `html` helpers are `(props, ...children)`: options and extra attributes in `props`, children as rest arguments.
- The date picker is the native `<input type="date">` on the `html` side; the Effect side draws the calendar. Its `today` is a required option, so a render never reads the clock.
- The table's parts are `tableRoot` (the `<table>`) and `tableContainer` (its scrolling wrapper), since `table` is the block. The switch is `switchInput`, since `switch` is a keyword.
- Icons are `Ui.icon(h, name)` and `icon(name)`, with names typed from Lucide. Lucide's renamed icons use their current names only.

## Icons and the showcase

- The sprite at `/__space/icons.svg` holds the icons the App's `app/` source names, found by scanning it, plus the Kit's own. Its path is fixed and ignores Vite's `base`.
- In dev the sprite also holds the showcase's icons, so `/ui` draws them all. `/ui` is served by `space dev` only. It later moved to `/__space/ui`, beside the sprite, so it can't clash with an App's own routes.

## Blocks

- `Ui.form(h, Form, options)` takes the `Form.of(Command)` state the Page keeps, so `Form.reject` and `precheck` work as with a hand-made form.
- `Ui.table(h, h.queries.<name>, options)` takes the Query's `AsyncResult`. Sort, filter and page are messages; the Page puts them in the Query's args (`Ui.Table.payload`, `Ui.Table.page(Row)`), so the server does them.
- `Ui.shell`'s state (palette, menu, scheme) is kept in the Page's Model, like any other. `Ui.Shell.update` keeps it and runs `ApplyScheme` when the scheme changes.
- The palette's first Escape clears its search, the second closes it. Picking a Page submits a GET form, so it works before any script loads.
- The account menu shows only when a user is given.

## mini-shopify

- Its home and shop Pages are in `Ui.shell`, with `Ui.form` for a new shop and `Ui.table` for products. Signing out runs `SignOut`, then reloads.
- The auth pages stay plain HTML, styled by a scoped block in `lib/ui/base.css`.
