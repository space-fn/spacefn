---
title: lib/
icon: components
---

# lib/

Code the features share and none of them owns: the UI kit and its design tokens, your own services, and small helpers.

```txt
lib/
├── ui/
│   ├── base.css           design tokens and base styles
│   └── button.ts          components every feature uses
├── auth/
│   └── admin.ts           requireAdmin, for _middleware.ts files
├── mailer.ts              a service, listed in app/entry.ts
└── format.ts              money, dates, plurals
```

Import it with `#lib/...`, in TypeScript and in CSS:

```ts
import { button } from "#lib/ui/button.ts";
```

```css [app/assets/site.css]
@import "#lib/ui/base.css";
```

## Design tokens and components

Keep the tokens in one stylesheet as custom properties, and have components use them:

```css [lib/ui/base.css]
:root {
	--color-text: #1f2328;
	--color-accent: #c2185b;
	--space-2: 0.5rem;
	--radius: 8px;
}
```

```ts [lib/ui/button.ts]
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

/** A button in the UI kit's style. */
export const button = <M, C extends View.Children<M>>(h: Html.H<M>, children: C) =>
	h.button.class("button").children(children);
```

## Services

A service of your own is an Effect `Context.Service` with a layer. Put it in `lib/` when every feature can use it, and list its layer in [`app/entry.ts`](1-app/1-entry.md). See [Services](../6-guides/6-services.md#your-own-services).

## The rule

`lib/` doesn't import `modules/`. That keeps it reusable, and makes the direction of every import obvious: `app/` → `modules/` → `lib/`.
