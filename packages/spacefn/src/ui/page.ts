/**
 * `Page`: the default export of a page route file. `.params` binds the path's
 * segments, `.search` names the query string's params, `.access` says who may
 * see it, and the rest is a plain Effect UI `Html.component` whose props are
 * `{ params, search }`, already loaded.
 *
 * ```ts
 * // app/routes/users/[id].ts
 * export default Page.params({ id: FindUser })
 *   .access("authenticated")
 *   .model(Model)
 *   .message(Message)
 *   .make({ init, update, view }); // $.props.params.id is a User
 * ```
 */
import { Option, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Component, Query as UiQuery } from "effect/ui";
import { Html } from "effect/ui/html";

import { setActiveLang, type LoadedLang } from "../lang/lang.ts";
import type { Access } from "./access.ts";
import { LangQuery } from "./lang.ts";
import {
	decodeSegment,
	queryBinding,
	queryPayload,
	type Bindings,
	type BoundParams,
} from "./params.ts";

export const PageTypeId = "~spacefn/Page";

/** What the server checks before it renders a page. */
export interface PageInfo {
	readonly bindings: Bindings;
	readonly access: Access<unknown, unknown>;
}

/** The path's segments as the URL has them. */
export type RawParams = Readonly<Record<string, string | undefined>>;

/** The query string's params a page names with `.search`, each there or not. */
export type SearchParams = Readonly<Record<string, string | undefined>>;

export const pageInfo = (value: unknown): PageInfo | undefined =>
	Predicate.hasProperty(value, PageTypeId) ? (value[PageTypeId] as PageInfo) : undefined;

/** effect/ui's own `QueryEntries`, which it does not export. */
type QueryEntries<S, M> = {
	readonly [K in keyof S]: M[K & keyof M] extends UiQuery.Query.Any
		? Component.QueryMany<M[K & keyof M]>
		: S[K] extends UiQuery.Query.Any
			? Component.QueryOne<S[K]>
			: never;
};

type Props<P extends Bindings> = {
	readonly params: BoundParams<P>;
	readonly search: SearchParams;
};

/** `queries` of `Html.component`, for a page's props, Model and messages. */
export type PageQueries<P extends Bindings, Model, Msg, S, M> = Component.DefineOptions<
	"Page",
	Model,
	Msg,
	Props<P>,
	never,
	S,
	M,
	QueryEntries<S, M>,
	never,
	never,
	Component.SharedReads,
	{},
	{},
	never,
	never
>["queries"];

type Make<P extends Bindings, Model, Msg, S, M> = ReturnType<
	typeof Html.component<"Page", Model, Msg, Props<P>, never, S, M>
>["make"];

type AnyCodec = Schema.Codec<any, any>;

interface State {
	readonly bindings: Bindings;
	readonly access: Access<unknown, unknown>;
	readonly queries?: unknown;
	readonly model: AnyCodec;
	readonly message: AnyCodec;
}

/** A page being built; `make` ends it in an `Html.component`. */
export interface PageBuilder<P extends Bindings, Model, Msg, S, M> {
	/**
	 * Who may see the page; anyone by default. An `"authenticated"` page sends
	 * visitors to `/login`. A policy runs after the params load, and gets them
	 * as `params`.
	 */
	readonly access: (access: Access<RawParams, BoundParams<P>>) => PageBuilder<P, Model, Msg, S, M>;
	/**
	 * The query string's params the page reads, as `$.props.search.<name>`: a
	 * string, or undefined when the URL has none. Codegen reads the names from
	 * this call, so give them as string literals.
	 */
	readonly search: (...names: readonly string[]) => PageBuilder<P, Model, Msg, S, M>;
	/** The page's own queries, as in `Html.component`; `$.props.params` has the bound params. */
	readonly queries: <S2 = {}, M2 = {}>(
		queries: PageQueries<P, Model, Msg, S2, M2>,
	) => PageBuilder<P, Model, Msg, S2, M2>;
	readonly model: <C extends AnyCodec>(model: C) => PageBuilder<P, C["Type"], Msg, S, M>;
	readonly message: <C extends AnyCodec>(message: C) => PageBuilder<P, Model, C["Type"], S, M>;
	readonly make: Make<P, Model, Msg, S, M>;
}

const notFound = (h: { readonly p: (...children: never[]) => unknown }) =>
	h.p("Not found" as never);

/** The Page's Locale and the Namespaces its `Lang.load` names, from the generated app. */
export interface PageLang {
	readonly locale: string;
	readonly namespaces: readonly string[];
}

/** The key of the Lang Query among the Page's; not an identifier, so no param takes it. */
const LANG = "~lang";

/**
 * The component the route renders: it loads each Query param and decodes each
 * Schema param from `{ route }`, and loads the Page's Translations when the App
 * has Lang files, then renders the page with `{ params }`. A param that names
 * nothing renders not found; the server answers 404 first.
 */
const outer = (bindings: Bindings, page: unknown) => {
	const queries: Record<string, unknown> = {};
	for (const [name, binding] of Object.entries(bindings)) {
		const query = queryBinding(name, binding);
		if (query)
			queries[name] = {
				query: query.query,
				args: ($: { readonly props: { readonly route: { readonly params: RawParams } } }) =>
					Option.getOrUndefined(queryPayload(query, $.props.route.params[name])),
			};
	}
	queries[LANG] = {
		query: LangQuery,
		args: ($: { readonly props: { readonly lang?: PageLang } }) => $.props.lang,
	};
	const Page = page as (h: unknown, options: unknown) => unknown;
	return Html.component({
		name: "PageParams",
		props: Schema.Struct({ route: Schema.Any, lang: Schema.optional(Schema.Any) }),
		model: Schema.Struct({}),
		message: Schema.Never,
		queries: queries as never,
	}).make({
		init: () => ({}),
		update: ($) => $.model,
		view: (h) => {
			const route = h.props.route as { readonly params: RawParams; readonly search?: SearchParams };
			const raw = route.params;
			const results = (h as unknown as { readonly queries: unknown }).queries as Readonly<
				Record<string, AsyncResult.AsyncResult<unknown, unknown>>
			>;
			const translations = results[LANG]!;
			let lang: LoadedLang | undefined;
			if (h.props.lang) {
				if (!AsyncResult.isSuccess(translations)) return h.p("Loading…") as never;
				lang = translations.value as LoadedLang;
				setActiveLang(lang);
			}
			const params: Record<string, unknown> = {};
			let loading = false;
			for (const [name, binding] of Object.entries(bindings)) {
				const result = results[name];
				if (result) {
					if (AsyncResult.isSuccess(result)) params[name] = result.value;
					else if (AsyncResult.isFailure(result)) return notFound(h as never) as never;
					else loading = true;
					continue;
				}
				const value = decodeSegment(binding as Schema.Top, raw[name]);
				if (Option.isNone(value)) return notFound(h as never) as never;
				params[name] = value.value;
			}
			if (loading) return h.p("Loading…") as never;
			return Page(h, {
				key: "page",
				props: { params, search: route.search ?? {}, ...(lang ? { lang } : {}) },
			}) as never;
		},
	});
};

const builder = <P extends Bindings, Model, Msg, S, M>(
	state: State,
): PageBuilder<P, Model, Msg, S, M> => ({
	access: (access) => builder({ ...state, access: access as Access<unknown, unknown> }),
	// The names are for codegen, which declares them on the page's route.
	search: () => builder(state),
	queries: (queries) => builder({ ...state, queries }),
	model: (model) => builder({ ...state, model }),
	message: (message) => builder({ ...state, message }),
	make: ((implementation: { readonly view: (h: never, ...rest: never[]) => unknown }) => {
		const page = Html.component({
			name: "Page",
			props: Schema.Struct({
				params: Schema.Any,
				search: Schema.Any,
				lang: Schema.optional(Schema.Any),
			}),
			model: state.model,
			message: state.message,
			...(state.queries === undefined ? {} : { queries: state.queries as never }),
		}).make({
			...implementation,
			// The Page's Translations, for `t` from `Lang.load`, whenever it draws on its own.
			view: (h: { readonly props: { readonly lang?: LoadedLang } }, ...rest: never[]) => {
				if (h.props.lang) setActiveLang(h.props.lang);
				return implementation.view(h as never, ...rest);
			},
		} as never);
		const info: PageInfo = { bindings: state.bindings, access: state.access };
		return Object.assign(outer(state.bindings, page), { [PageTypeId]: info });
	}) as unknown as Make<P, Model, Msg, S, M>,
});

/**
 * Starts a page from its path's params: each a Query, run with
 * `{ [param]: segment }` to load the record, or a Schema that decodes the
 * segment. Either failing makes the page a 404.
 */
const params = <const P extends Bindings>(bindings: P): PageBuilder<P, {}, never, {}, {}> =>
	builder({ bindings, access: "anyone", model: Schema.Struct({}), message: Schema.Never });

const noParams = params({});

/**
 * Starts a page with `.params`, or one whose path has none with any other step.
 * Typed by name: declaration emit can't spell the inferred type.
 */
export const Page: { readonly params: typeof params } & Omit<typeof noParams, never> = {
	params,
	access: noParams.access,
	search: noParams.search,
	queries: noParams.queries,
	model: noParams.model,
	message: noParams.message,
	make: noParams.make,
};
