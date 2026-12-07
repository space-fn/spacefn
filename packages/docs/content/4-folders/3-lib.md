---
title: lib/
icon: components
---

# lib/

`lib/` holds code that several features share and none of them owns: UI pieces every page uses, your own services, and small helpers.

Why not put it in a feature? Because then one feature would import another just for a helper, and the two could no longer change apart. Code in `lib/` belongs to no feature, so any of them can use it.

```txt
lib/
├── ui/
│   ├── base.css           layout every page shares
│   └── empty.ts           components every feature uses
├── auth/
│   └── admin.ts           requireAdmin, for _middleware.ts files
├── mailer.ts              a service, listed in app/entry.ts
└── format.ts              counts, dates, money
```

Import it with `#lib/...`, in TypeScript and in CSS:

```ts [modules/todos/components.ts]
import { count } from "#lib/format.ts";
```

```css [app/assets/site.css]
@import "spacefn/ui/kit.css";
@import "../theme.css";
@import "#lib/ui/base.css";
```

## Styles

The look comes from the [Kit](../6-guides/11-kit.md): its components and its design tokens, such as `--primary` and `--radius`. Change the tokens in `app/theme.css`, not here.

`lib/ui/base.css` is for what the Kit doesn't decide: the layout every page shares. It uses the Kit's tokens, so it follows the Theme:

```css [lib/ui/base.css]
body {
	max-width: 32rem;
	margin: calc(var(--spacing) * 12) auto;
	padding: 0 calc(var(--spacing) * 4);
}
```

## Components

A component every feature uses is a function of a page's `h` and plain values. It can build on the Kit's own components, from `spacefn/ui/kit`:

```ts [lib/ui/empty.ts]
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Ui } from "spacefn/ui/kit";

/** What a list shows when it has nothing in it: a line of text and an action. */
export const emptyState = <M, R>(h: Html.H<M>, text: string, action: View.Content<M, R>) =>
	Ui.card(h).children(Ui.cardContent(h).children(h.p.children(text), action));
```

A page calls it like any element:

```ts
emptyState(h, "Nothing to do yet.", Ui.button(h).children("Add a todo"));
```

A component that only one feature draws belongs in that feature's folder instead, such as `modules/todos/components.ts`.

## Helpers

A helper is a plain function. It needs nothing from spacefn, so it's the easiest code to test:

```ts [lib/format.ts]
/** "No todos", "1 todo", "3 todos". */
export const count = (n: number, noun: string) =>
	n === 0 ? `No ${noun}s` : `${n} ${noun}${n === 1 ? "" : "s"}`;

/** A day as people read it in this locale, such as "Mon, Dec 7". */
export const day = (date: Date, locale = "en") =>
	new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric" }).format(
		date,
	);
```

## Services

A service of your own is an Effect `Context.Service` with a layer. Put it in `lib/` when every feature can use it, such as a mailer, and list its layer in [`app/entry.ts`](1-app/1-entry.md). See [Your own services](../6-guides/6-services.md#your-own-services) for a whole one.

## The rule

`lib/` never imports from `modules/`. That keeps it reusable, and makes the direction of every import plain: `app/` → `modules/` → `lib/`. spacefn doesn't check this; it's a habit the docs and the new app follow.
