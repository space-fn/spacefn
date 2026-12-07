# The UI Kit is one markup contract with two renderers

spacefn ships a styled **Kit** for SaaS dashboards. Its contract is markup and CSS, not a component API: classes `ui-<name>` and `ui-<name>-<part>`, variants and sizes as `data-variant` and `data-size` (left off for the default), the layers `ui.fonts, ui.theme, ui.base, ui.components, ui.utilities` with app CSS unlayered so it always wins, and `light-dark()` tokens with shadcn names: shadcn's neutral theme is the default, and each App overrides it in its own user-owned `theme.css`. Two renderers draw that markup and a test holds them to the same output: Effect UI builders for **Pages**, the primary API, and `html` helpers with a delegated client script for Datastar pages such as landing pages.

Behaviour comes from the platform first (`<dialog>`, `popover`, invoker commands, `interestfor`, `<select>`, `:user-invalid`), so a dialog or popover needs no Model state or messages. Where the platform has nothing (combobox, calendar, menus, carousel, sortable), Pages use `effect/ui/kit`'s headless behaviour; only the Datastar renderer uses delegated document listeners, which would fight Effect UI's virtual DOM.

## Considered options

- Effect UI only, with plain classes for Datastar pages: rejected; landing pages need the same dialogs, menus and toasts, and the markup contract makes a second renderer cheap.
- Every component controlled through the Model, as `effect/ui/kit` is: rejected as the default; it costs a Model field and two messages per dialog. Components take `open` and a message when a Page needs control.
- Copying components into the project, as shadcn does: rejected as the default; upgrades would stop reaching users. The Theme is the user-owned part instead.
