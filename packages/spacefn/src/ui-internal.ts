/**
 * What the generated browser entry and app view use: not for apps, so it
 * may change in any release.
 */
import type { View } from "effect/ui";

import type { UiPage } from "./ui.ts";
import type { PageTranslations } from "./ui/page.ts";

export { apiClient, RPC_PATH } from "./ui/api.ts";
export { translationLayer } from "./ui/lang.ts";

const takesRoute = (page: UiPage): boolean => {
	const fields = (page.props as { readonly fields?: Readonly<Record<string, unknown>> }).fields;
	return fields !== undefined && Object.hasOwn(fields, "route");
};

/**
 * One page in the generated app's view, keyed by its path so a new path
 * mounts a fresh page: with `{ route }` as its props when it declares them.
 */
export const pageView = <Msg, R>(
	h: View.HelperBase<Msg, unknown>,
	page: UiPage<R>,
	route: unknown,
	key: string,
	/** The Locale and the Namespaces the page loads, when the App has Lang files. */
	lang?: PageTranslations,
): View.Child<Msg, R> =>
	(page as unknown as (h: unknown, options: unknown) => View.Child<Msg, R>)(h, {
		key,
		props: takesRoute(page) ? { route, ...(lang ? { lang } : {}) } : {},
	});
