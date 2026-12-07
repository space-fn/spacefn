/** Where a pinned scheme is remembered. */
export const SCHEME_KEY = "ui-scheme";

export type Scheme = "light" | "dark" | "system";

/** The scheme after `scheme`, as the toggle cycles: system, light, dark. */
export const nextScheme = (scheme: Scheme): Scheme =>
	scheme === "system" ? "light" : scheme === "light" ? "dark" : "system";

/**
 * Applies a scheme: `system` takes the `<meta name="color-scheme">` out, the
 * others pin it, and the choice is remembered.
 */
export const applyScheme = (scheme: Scheme): void => {
	let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
	if (scheme === "system") meta?.remove();
	else {
		if (!meta) {
			meta = document.createElement("meta");
			meta.name = "color-scheme";
			document.head.appendChild(meta);
		}
		meta.content = scheme;
	}
	for (const button of document.querySelectorAll<HTMLElement>(".ui-theme-toggle"))
		button.dataset.scheme = scheme;
	try {
		if (scheme === "system") localStorage.removeItem(SCHEME_KEY);
		else localStorage.setItem(SCHEME_KEY, scheme);
	} catch {}
};

/** The scheme the page has now. */
export const currentScheme = (): Scheme => {
	const content = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content;
	return content === "light" || content === "dark" ? content : "system";
};

/** A click on a `.ui-theme-toggle` moves to the next scheme. */
export const onThemeToggle = (event: Event): boolean => {
	const button = (event.target as Element).closest(".ui-theme-toggle");
	if (!button) return false;
	applyScheme(nextScheme(currentScheme()));
	return true;
};

/** Marks every toggle with the page's scheme, after the head script pinned it. */
export const syncThemeToggles = (): void => {
	const scheme = currentScheme();
	for (const button of document.querySelectorAll<HTMLElement>(".ui-theme-toggle"))
		button.dataset.scheme = scheme;
};
