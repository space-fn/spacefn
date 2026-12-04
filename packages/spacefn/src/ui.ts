/**
 * `spacefn/ui`: what the generated Effect UI app (`.space/ui/`) uses in the
 * browser and on the server. A page is a file in `app/routes/` that imports
 * `effect/ui`; its default export is a component:
 *
 * ```ts
 * // app/routes/users/[id].ts
 * import { Schema } from "effect";
 * import { Html } from "effect/ui/html";
 * import { AppRoute } from "#space/ui/routes.ts";
 *
 * export default Html.component({
 *   name: "UserPage",
 *   props: Schema.Struct({ route: AppRoute.cases.UsersId }),
 *   model: Schema.Struct({}),
 *   message: Schema.Never,
 * }).make({
 *   init: () => ({}),
 *   update: ($) => $.model,
 *   view: (h) => h.h1(`User ${h.props.route.params.id}`),
 * });
 * ```
 *
 * A page that declares a `route` prop gets its route; one that doesn't gets no props.
 */
import type { Component, View } from "effect/ui";

export { apiClient, RPC_PATH, type ApiModule } from "./ui/api.ts";

/** A page: any component; its requirements surface in the app's. */
export type UiPage<R = any> = Component.Mountable<any, any, R>;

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
): View.Child<Msg, R> =>
	(page as unknown as (h: unknown, options: unknown) => View.Child<Msg, R>)(h, {
		key,
		props: takesRoute(page) ? { route } : {},
	});
