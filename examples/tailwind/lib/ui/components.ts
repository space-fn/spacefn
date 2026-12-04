import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

// The UI kit: view functions every feature uses, built from Tailwind classes and the
// theme's tokens. Write class names out in full, so Tailwind finds them in this file.
// Each takes the page's `h`, so it works in any page, whatever its messages.

export const card = <M, C extends View.Children<M>>(h: Html.H<M>, children: C) =>
	h.article
		.class(
			"rounded-card border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-gray-900",
		)
		.children(children);

const TONES = {
	brand: "bg-brand-50 text-brand-700",
	gray: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
} as const;

export const badge = <M>(h: Html.H<M>, text: string, tone: keyof typeof TONES = "gray") =>
	h.span.class(`rounded-full px-2 py-0.5 text-xs font-medium ${TONES[tone]}`).children(text);
