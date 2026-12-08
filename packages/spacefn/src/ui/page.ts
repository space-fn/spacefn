/**
 * `Page`: the default export of a page route file. `.params` binds the path's
 * segments, `.search` decodes the query string's params, `.access` says who may
 * see it, and the rest is a plain Effect UI `Html.component` whose props are
 * `{ params, search }`, already loaded.
 *
 * ```ts
 * // app/routes/users/[id].ts
 * export default Page.params({ id: FindUser })
 *   .access("authenticated")
 *   .model(Model)
 *   .message(Message)
 *   .channel(UserChannel, ({ params }) => ({ id: String(params.id.id) }))
 *   .make({ init, update, view }); // $.props.params.id is a User
 * ```
 */
import { Option, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Component, Query as UiQuery } from "effect/ui";
import { Html } from "effect/ui/html";

import { setActiveLang, type LoadedLang } from "../lang/lang.ts";
import {
	channelInfo,
	Reconnected,
	type Channel,
	wireMessages,
	type ChannelInfo,
	type ParamsOf,
	type PresenceMessage,
} from "../realtime/channel.ts";
import { channelSubscription } from "../realtime/client.ts";
import { applyPresence, type PresenceChannel } from "../realtime/presence.ts";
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

/** The query string's params as the URL has them. */
export type SearchParams = Readonly<Record<string, string | undefined>>;

/** What `.search` takes: a Schema per query string param, decoding its text. */
export type SearchFields = Readonly<Record<string, Schema.Codec<any, string>>>;

/** The decoded query string params: each one there only when the URL has it and it decodes. */
export type SearchOf<Q extends SearchFields> = { readonly [K in keyof Q]?: Q[K]["Type"] };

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

type Props<P extends Bindings, Q extends SearchFields = {}> = {
	readonly params: BoundParams<P>;
	readonly search: SearchOf<Q>;
};

/** `queries` of `Html.component`, for a page's props, Model and messages. */
export type PageQueries<
	P extends Bindings,
	Model,
	Msg,
	S,
	M,
	Q extends SearchFields = {},
> = Component.DefineOptions<
	"Page",
	Model,
	Msg,
	Props<P, Q>,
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

type Make<P extends Bindings, Model, Msg, S, M, Q extends SearchFields> = ReturnType<
	typeof Html.component<"Page", Model, Msg, Props<P, Q>, never, S, M>
>["make"];

type AnyCodec = Schema.Codec<any, any>;

/** A Channel the Page subscribes to while it shows, with the params it picks. */
interface PageChannel {
	readonly info: ChannelInfo;
	readonly params: (props: Props<Bindings>) => Readonly<Record<string, string>>;
}

interface State {
	readonly bindings: Bindings;
	readonly search: SearchFields;
	readonly access: Access<unknown, unknown>;
	readonly queries?: unknown;
	readonly model: AnyCodec;
	readonly message: AnyCodec;
	readonly channels: readonly PageChannel[];
}

/** What `.channel` asks of a Page's Model for a Presence Channel: its member list. */
type MembersIn<Model, Member> = Model extends { readonly members: ReadonlyArray<Member> }
	? unknown
	: { readonly "~spacefn/Model needs": "members: Channel.members" };

/**
 * A page being built; `make` ends it in an `Html.component`. `C` is the
 * messages its Channels send, which reach `update` beside its own.
 */
export interface PageBuilder<
	P extends Bindings,
	Model,
	Msg,
	S,
	M,
	C = never,
	Q extends SearchFields = {},
> {
	/**
	 * Who may see the page; anyone by default. An `"authenticated"` page sends
	 * visitors to `/login`. A Check runs after the params load, and gets them
	 * as `params`.
	 */
	readonly access: (
		access: Access<RawParams, BoundParams<P>>,
	) => PageBuilder<P, Model, Msg, S, M, C, Q>;
	/**
	 * The query string's params the page reads, each a Schema from its text,
	 * as `$.props.search.<name>`: undefined when the URL has none or it doesn't
	 * decode. Codegen reads the names from this call, so write the record here.
	 *
	 * ```ts
	 * Page.search({ q: Schema.String, page: Schema.NumberFromString })
	 * ```
	 */
	readonly search: <const Q2 extends SearchFields>(
		fields: Q2,
	) => PageBuilder<P, Model, Msg, S, M, C, Q2>;
	/** The page's own queries, as in `Html.component`; `$.props.params` has the bound params. */
	readonly queries: <S2 = {}, M2 = {}>(
		queries: PageQueries<P, Model, Msg, S2, M2, Q>,
	) => PageBuilder<P, Model, Msg, S2, M2, C, Q>;
	readonly model: <Model2 extends AnyCodec>(
		model: Model2,
	) => PageBuilder<P, Model2["Type"], Msg, S, M, C, Q>;
	readonly message: <Message extends AnyCodec>(
		message: Message,
	) => PageBuilder<P, Model, Message["Type"], S, M, C, Q>;
	/**
	 * Subscribes to an `"rpc"` Channel while the page shows, with the params
	 * `params` picks from the page's props: each message it sends reaches
	 * `update`, and `Reconnected` after the connection broke and came back, when
	 * the page fetches again what it shows.
	 */
	readonly channel: {
		/**
		 * A Presence Channel also keeps the Model's `members`, declared as
		 * `members: RoomPresence.members`, up to date before `update` gets
		 * `Here`, `Joining` or `Leaving`. A Page subscribes to one.
		 */
		<Path extends string, Member, Messages extends Schema.Top>(
			channel: PresenceChannel<Path, Member, Messages, "rpc"> & MembersIn<Model, Member>,
			params: (props: Props<P, Q>) => ParamsOf<Path>,
		): PageBuilder<
			P,
			Model,
			Msg,
			S,
			M,
			C | Messages["Type"] | Reconnected | PresenceMessage<Member>,
			Q
		>;
		<Path extends string, Messages extends Schema.Top>(
			channel: Channel<Path, Messages, "rpc"> & { readonly members?: never },
			params: (props: Props<P, Q>) => ParamsOf<Path>,
		): PageBuilder<P, Model, Msg, S, M, C | Messages["Type"] | Reconnected, Q>;
	};
	readonly make: Make<P, Model, Msg | C, S, M, Q>;
}

const notFound = (h: { readonly p: (...children: never[]) => unknown }) =>
	h.p("Not found" as never);

/** The Page's Locale and the Namespaces its `Translation.load` names, from the generated app. */
export interface PageTranslations {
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
const outer = (bindings: Bindings, search: SearchFields, page: unknown) => {
	const queries: Record<string, unknown> = {};
	for (const [name, binding] of Object.entries(bindings)) {
		const query = queryBinding(name, binding);
		if (query)
			queries[name] = {
				query: query.query,
				args: ($: { readonly props: { readonly route: { readonly params: RawParams } } }) =>
					Option.getOrUndefined(queryPayload(query, $.props.route.params)),
			};
	}
	queries[LANG] = {
		query: LangQuery,
		args: ($: { readonly props: { readonly lang?: PageTranslations } }) => $.props.lang,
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
				props: {
					params,
					search: decodeSearch(search, route.search ?? {}),
					...(lang ? { lang } : {}),
				},
			}) as never;
		},
	});
};

/** Each query string param the page names, decoded; one missing or that doesn't decode is left out. */
export const decodeSearch = (fields: SearchFields, raw: SearchParams): Record<string, unknown> => {
	const search: Record<string, unknown> = {};
	for (const [name, schema] of Object.entries(fields)) {
		const value = raw[name] === undefined ? Option.none() : decodeSegment(schema, raw[name]);
		if (Option.isSome(value)) search[name] = value.value;
	}
	return search;
};

/** An `update` function, as effect/ui calls it. */
type AnyUpdate = (
	$: { readonly model: unknown; readonly combine: (...updates: AnyUpdate[]) => unknown },
	message: unknown,
) => unknown;

const isPresenceMessage = (channel: string, message: unknown) =>
	(Predicate.isTagged(message, "Here") ||
		Predicate.isTagged(message, "Joining") ||
		Predicate.isTagged(message, "Leaving")) &&
	(message as { readonly channel?: unknown }).channel === channel;

/**
 * @internal The Page's `update`, after the Presence Channel's messages update its
 * Model's `members`. An update by tag with none for one of them keeps the Model.
 */
export const keepMembers = (
	channel: string,
	update: AnyUpdate | Readonly<Record<string, AnyUpdate>>,
): AnyUpdate => {
	const own: AnyUpdate =
		typeof update === "function"
			? update
			: ($, message) => {
					const slice = update[(message as { readonly _tag: string })._tag];
					return slice ? slice($, message) : $.model;
				};
	const members: AnyUpdate = ($, message) => {
		const model = $.model as { readonly members?: ReadonlyArray<unknown> };
		return {
			...model,
			members: applyPresence(model.members ?? [], message as PresenceMessage<unknown>),
		};
	};
	return ($, message) =>
		isPresenceMessage(channel, message) ? $.combine(members, own) : own($, message);
};

const builder = <P extends Bindings, Model, Msg, S, M, C, Q extends SearchFields>(
	state: State,
): PageBuilder<P, Model, Msg, S, M, C, Q> => ({
	access: (access) => builder({ ...state, access: access as Access<unknown, unknown> }),
	// Codegen also reads the names, and declares them on the page's route.
	search: (search) => builder({ ...state, search }),
	queries: (queries) => builder({ ...state, queries }),
	model: (model) => builder({ ...state, model }),
	message: (message) => builder({ ...state, message }),
	channel: ((channel: unknown, params: PageChannel["params"]) => {
		const info = channelInfo(channel)!;
		if (info.member && state.channels.some((c) => c.info.member))
			throw new Error(`A Page subscribes to one Presence Channel; ${info.path} is a second`);
		return builder({ ...state, channels: [...state.channels, { info, params }] });
	}) as unknown as PageBuilder<P, Model, Msg, S, M, C, Q>["channel"],
	make: ((implementation: {
		readonly view: (h: never, ...rest: never[]) => unknown;
		readonly update: AnyUpdate | Readonly<Record<string, AnyUpdate>>;
		readonly subscriptions?: (context: never) => readonly unknown[];
	}) => {
		const { channels } = state;
		const message =
			channels.length === 0
				? state.message
				: (Schema.Union([
						state.message,
						Reconnected,
						...channels.map((c) => wireMessages(c.info)),
					]) as unknown as AnyCodec);
		const presence = channels.find((c) => c.info.member)?.info.path;
		const page = Html.component({
			name: "Page",
			props: Schema.Struct({
				params: Schema.Any,
				search: Schema.Any,
				lang: Schema.optional(Schema.Any),
			}),
			model: state.model,
			message,
			...(state.queries === undefined ? {} : { queries: state.queries as never }),
		}).make({
			...implementation,
			...(presence === undefined ? {} : { update: keepMembers(presence, implementation.update) }),
			...(channels.length === 0
				? {}
				: {
						subscriptions: (context: { readonly props: Props<Bindings> }) => [
							...(implementation.subscriptions?.(context as never) ?? []),
							...channels.map((c) => channelSubscription(c.info, c.params(context.props))),
						],
					}),
			// The Page's Translations, for `t` from `Translation.load`, whenever it draws on its own.
			view: (h: { readonly props: { readonly lang?: LoadedLang } }, ...rest: never[]) => {
				if (h.props.lang) setActiveLang(h.props.lang);
				return implementation.view(h as never, ...rest);
			},
		} as never);
		const info: PageInfo = { bindings: state.bindings, access: state.access };
		return Object.assign(outer(state.bindings, state.search, page), { [PageTypeId]: info });
	}) as unknown as Make<P, Model, Msg | C, S, M, Q>,
});

/**
 * Starts a page from its path's params: each a Query, run with
 * `{ [param]: segment }` to load the record, or a Schema that decodes the
 * segment. Either failing makes the page a 404.
 */
const params = <const P extends Bindings>(bindings: P): PageBuilder<P, {}, never, {}, {}> =>
	builder({
		bindings,
		search: {},
		access: "anyone",
		model: Schema.Struct({}),
		message: Schema.Never,
		channels: [],
	});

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
	channel: noParams.channel,
	make: noParams.make,
};
