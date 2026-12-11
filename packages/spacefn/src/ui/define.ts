/**
 * `Query.make` and `Command.make`: the server's Queries and Commands, declared
 * in a module's `api.ts`. Browser-safe: pages import them, and the server
 * implements them with `Api.handle` in the `api.server.ts` beside it.
 */
import { Predicate, Schema, SchemaIssue } from "effect";
import { Command as UiCommand, Query as UiQuery, type Component } from "effect/ui";

import type { DurationInput } from "../duration.ts";
import { isKitCommandName, type KitCommandName } from "../kit/commands.ts";
import { eventTopic, isLiveTopic, topicOf, type LiveTopic } from "../services/bus.ts";
import type { Access, EventTag, UserFor } from "./access.ts";

/**
 * A payload that failed its schema: the first messages per field, the 422 of a
 * Command. `Validation.reject(form, error.fields)` shows them in a form.
 */
export class FieldErrors extends Schema.TaggedError<FieldErrors>()("FieldErrors", {
	fields: Schema.Record(Schema.String, Schema.Array(Schema.String)),
}) {}

const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1();

/** The messages per top-level field of a schema error; an issue about the whole payload is under `""`. */
export const fieldErrorsOf = (error: Schema.SchemaError): FieldErrors => {
	const fields: Record<string, string[]> = {};
	for (const issue of issuesOf(error.issue).issues) {
		const head = issue.path?.[0];
		const field = head === undefined ? "" : String(typeof head === "object" ? head.key : head);
		(fields[field] ??= []).push(issue.message);
	}
	return new FieldErrors({ fields });
};

/** The Context key of a Query made with {@link makeQuery}: one per name. */
export interface QueryId<Name extends string> {
	readonly "~spacefn/Query": Name;
}

/** The Context key of a Command made with {@link makeCommand}: one per name. */
export interface CommandId<Name extends string> {
	readonly "~spacefn/Command": Name;
}

export const ApiTypeId = "~spacefn/Api";

/** What the server needs to check and run a Query or Command. */
export interface ApiInfo {
	readonly kind: "query" | "command";
	readonly payload: Schema.Top;
	readonly access: Access<any>;
	/** The declared errors; anything else the handler fails with is a defect. */
	readonly errors: Schema.Top;
	/**
	 * A live Query's Bus topics: it runs again on each, for as long as a page
	 * watches it. A function gives them per call, from its user and payload.
	 */
	readonly refreshOn?: readonly string[] | RefreshTopics;
	/** A Command's precheck: the Command it checks the payload of, without running it. */
	readonly precheckOf?: string;
}

export const apiInfo = (value: unknown): ApiInfo | undefined =>
	Predicate.hasProperty(value, ApiTypeId) ? (value[ApiTypeId] as ApiInfo) : undefined;

type Errors = ReadonlyArray<Schema.Top>;

/** The declared errors as one schema; `Never` when there are none. */
const unionOf = (errors: Errors): Schema.Top =>
	errors.length === 0
		? Schema.Never
		: errors.length === 1
			? errors[0]!
			: Schema.Union(errors as [Schema.Top, ...Schema.Top[]]);

type ErrorUnion<Es extends Errors> = Es extends readonly [] ? Schema.Never : Schema.Union<Es>;

type Payload<In extends Schema.Struct.Fields> = Schema.Struct<In>["Type"];

export interface QueryOptions<
	In extends Schema.Struct.Fields,
	Success extends Schema.Top,
	Es extends Errors,
	A extends Access<Payload<In>> = Access<Payload<In>>,
> {
	readonly payload?: In;
	readonly success: Success;
	readonly errors?: Es;
	/** Who may call it. The handler's `user` is set whenever this requires one. */
	readonly access: A;
	/** How long a result stays fresh, or `"forever"`; see effect/ui `Query.Service`. */
	readonly staleTime: DurationInput | "forever";
	/** Fetches it again this often while a page shows it: a dashboard's poll. */
	readonly refetchInterval?: DurationInput;
	readonly refreshOn?: never;
	readonly idleTimeToLive?: DurationInput;
	readonly tags?: ReadonlyArray<UiQuery.Tag>;
	readonly persist?: boolean;
}

/**
 * An Event class, or its tag: `ProductSold` or `"ProductSold"`. The tag keeps
 * the Event's code out of the browser, and is checked against the Event tags
 * codegen finds.
 */
export type RefreshOn = { readonly tag: string } | EventTag;

/** What a per-call `refreshOn` gets: the caller, once `access` let them in, and the payload. */
export interface RefreshContext<U, P> {
	readonly user: U;
	readonly payload: P;
}

/** @internal A per-call `refreshOn` as the server runs it: the Bus topics to watch. */
export type RefreshTopics = (context: RefreshContext<any, any>) => readonly string[];

/** A live Query's options: `refreshOn` in place of `staleTime`. */
export interface LiveQueryOptions<
	In extends Schema.Struct.Fields,
	Success extends Schema.Top,
	Es extends Errors,
	A extends Access<Payload<In>> = Access<Payload<In>>,
> extends Omit<QueryOptions<In, Success, Es, A>, "staleTime" | "refreshOn"> {
	/**
	 * The Events that run it again, in every browser that has it open, over
	 * the Bus Capability. Each run checks `access` again. Fresh while open.
	 *
	 * A function picks them for each caller, once `access` has let them in:
	 * `({ user }) => [Live.notifications(user)]` runs again only for the
	 * user a notification was sent to.
	 */
	readonly refreshOn:
		| ReadonlyArray<RefreshOn>
		| ((context: RefreshContext<UserFor<A>, Payload<In>>) => ReadonlyArray<RefreshOn | LiveTopic>);
	readonly staleTime?: never;
	readonly refetchInterval?: never;
}

type QueryExtras<A> = { readonly [ApiTypeId]: ApiInfo; readonly access: A };

/**
 * A live Query: the server streams its result, and runs it again when one
 * of its `refreshOn` Events is dispatched, as long as a page watches it.
 *
 * ```ts
 * export const Stock = Query.make("Stock", {
 *   payload: { product: ProductId },
 *   success: Schema.Number,
 *   access: "anyone",
 *   refreshOn: [ProductSold],
 * });
 * ```
 */
export function makeQuery<
	const Name extends string,
	Success extends Schema.Top,
	const In extends Schema.Struct.Fields = {},
	const Es extends Errors = [],
	const A extends Access<Payload<In>> = Access<Payload<In>>,
>(
	name: Name,
	options: LiveQueryOptions<In, Success, Es, A>,
): UiQuery.StreamService<QueryId<Name>, Name, Schema.Struct<In>, Success, ErrorUnion<Es>> &
	QueryExtras<A>;
// The plain Query comes last: a call that matches neither overload is reported
// against it, so a missing `staleTime` is named, not the live one's `refreshOn`.
/**
 * A Query the server answers. Its `access` is checked on every call, and only
 * its declared `errors` reach the page; any other failure is a defect.
 *
 * ```ts
 * export const FindShop = Query.make("FindShop", {
 *   payload: { shop: Slug },
 *   success: Shop,
 *   errors: [NotFound],
 *   access: "anyone",
 *   staleTime: "1 minute",
 * });
 * ```
 */
export function makeQuery<
	const Name extends string,
	Success extends Schema.Top,
	const In extends Schema.Struct.Fields = {},
	const Es extends Errors = [],
	const A extends Access<Payload<In>> = Access<Payload<In>>,
>(
	name: Name,
	options: QueryOptions<In, Success, Es, A>,
): UiQuery.Service<QueryId<Name>, Name, Schema.Struct<In>, Success, ErrorUnion<Es>> &
	QueryExtras<A>;
export function makeQuery(
	name: string,
	options: QueryOptions<any, Schema.Top, Errors> | LiveQueryOptions<any, Schema.Top, Errors>,
): unknown {
	const payload = options.payload ?? {};
	const errors = unionOf(options.errors ?? []);
	const { access, success, idleTimeToLive, tags, persist } = options;
	const shared = {
		args: payload,
		success,
		error: errors,
		...(idleTimeToLive === undefined ? {} : { idleTimeToLive }),
		...(tags === undefined ? {} : { tags }),
		...(persist === undefined ? {} : { persist }),
	};
	const topic = (event: RefreshOn | LiveTopic) =>
		isLiveTopic(event) ? topicOf(event) : eventTopic(typeof event === "string" ? event : event.tag);
	const declared = options.refreshOn;
	const refreshOn: ApiInfo["refreshOn"] =
		declared === undefined
			? undefined
			: typeof declared === "function"
				? (context) =>
						(declared as (c: unknown) => ReadonlyArray<RefreshOn | LiveTopic>)(context).map(topic)
				: declared.map(topic);
	const service = refreshOn
		? UiQuery.StreamService()(name, shared as never)
		: UiQuery.Service()(name, {
				...shared,
				staleTime: options.staleTime === "forever" ? "Infinity" : options.staleTime,
				...(options.refetchInterval === undefined
					? {}
					: { refetchInterval: options.refetchInterval }),
			} as never);
	const info: ApiInfo = {
		kind: "query",
		payload: Schema.Struct(payload),
		access,
		errors,
		...(refreshOn ? { refreshOn } : {}),
	};
	return Object.assign(service, { [ApiTypeId]: info, access });
}

export interface CommandOptions<
	In extends Schema.Struct.Fields,
	Success extends Schema.Top,
	Es extends Errors,
	A extends Access<Payload<In>> = Access<Payload<In>>,
	Pre extends boolean = boolean,
> {
	readonly payload?: In;
	/** Defaults to `Component.Noop`: the Command answers nothing. */
	readonly success?: Success;
	readonly errors?: Es;
	/** Who may call it. The handler's `user` is set whenever this requires one. */
	readonly access: A;
	/** The queries to refetch after it succeeds; see effect/ui `Command.Service`. */
	readonly invalidates?: (payload: Payload<In>) => ReadonlyArray<UiQuery.Target>;
	/**
	 * Gives it a `precheck` Query: the server validates some fields of a
	 * payload, e.g. "that email is taken", and never runs the handler. A
	 * `Form.make` form asks it, debounced, as the user fills those fields in.
	 */
	readonly precheck?: Pre;
}

/** What a precheck answers: the messages per field, none for a field that passes. */
export const PrecheckResult = Schema.Record(Schema.String, Schema.Array(Schema.String));

/** A precheck's payload: any of the Command's fields, encoded as the form holds them. */
export type PrecheckFields<In extends Schema.Struct.Fields> = {
	readonly [K in keyof In]: Schema.optionalKey<Schema.toEncoded<In[K]>>;
};

/** The `precheck` Query of a Command named `Name`. */
export type Precheck<Name extends string, In extends Schema.Struct.Fields> = UiQuery.Service<
	QueryId<`${Name}.precheck`>,
	`${Name}.precheck`,
	Schema.Struct<PrecheckFields<In>>,
	typeof PrecheckResult,
	Schema.Never
> & { readonly [ApiTypeId]: ApiInfo };

const makePrecheck = (name: string, payload: Schema.Struct.Fields, access: Access<any>) => {
	// Sent as the form holds them: the server decodes each with the Command's schema.
	const fields = Object.fromEntries(
		Object.keys(payload).map((key) => [key, Schema.optionalKey(Schema.Unknown)]),
	);
	const service = UiQuery.Service()(`${name}.precheck`, {
		args: fields,
		success: PrecheckResult,
		staleTime: "30 seconds",
	} as never);
	const info: ApiInfo = {
		kind: "query",
		payload: Schema.Struct(fields),
		access,
		errors: Schema.Never,
		precheckOf: name,
	};
	return Object.assign(service, { [ApiTypeId]: info });
};

/**
 * A Command the server runs. Its `access` is checked on every call. A payload
 * that fails its schema fails with {@link FieldErrors}, in the browser before
 * it is sent and on the server after; only those and the declared `errors`
 * reach the page, and any other failure is a defect.
 *
 * ```ts
 * export const CreateShop = Command.make("CreateShop", {
 *   payload: { slug: Slug, name: Schema.NonEmptyString },
 *   access: "authenticated",
 *   errors: [Conflict],
 * });
 * ```
 *
 * The Kit's own Command names are reserved: naming one is a type error.
 */
export const makeCommand = <
	const Name extends string,
	const In extends Schema.Struct.Fields = {},
	Success extends Schema.Top = Component.NoopSchema,
	const Es extends Errors = [],
	const A extends Access<Payload<In>> = Access<Payload<In>>,
	const Pre extends boolean = false,
>(
	name: Name & (Name extends KitCommandName ? never : unknown),
	options: CommandOptions<In, Success, Es, A, Pre>,
): UiCommand.Service<
	CommandId<Name>,
	Name,
	Payload<In>,
	Success,
	false,
	Schema.Union<[...Es, typeof FieldErrors]>
> & {
	readonly [ApiTypeId]: ApiInfo;
	readonly access: A;
	/** The fields the payload has, for `Form.make`. */
	readonly fields: In;
} & (Pre extends true ? { readonly precheck: Precheck<Name, In> } : {}) => {
	if (isKitCommandName(name)) throw new Error(`Command ${name} is the Kit's: give it another name`);
	const payload = options.payload ?? ({} as In);
	const declared = unionOf(options.errors ?? []);
	const errors = Schema.Union([...(options.errors ?? []), FieldErrors]);
	const service = UiCommand.Service<CommandId<Name>>()(name, {
		args: payload,
		error: errors,
		...(options.success === undefined ? {} : { success: options.success }),
		...(options.invalidates === undefined ? {} : { invalidates: options.invalidates }),
	} as never) as unknown as UiCommand.Service<
		CommandId<Name>,
		Name,
		Payload<In>,
		Success,
		false,
		Schema.Union<[...Es, typeof FieldErrors]>
	>;
	const info: ApiInfo = {
		kind: "command",
		payload: Schema.Struct(payload),
		access: options.access,
		errors: declared,
	};
	return Object.assign(service, {
		[ApiTypeId]: info,
		access: options.access as A,
		fields: payload,
		...(options.precheck ? { precheck: makePrecheck(name, payload, options.access) } : {}),
	}) as never;
};

/** effect/ui's `Query`, with `make` for a Query the server answers. */
export const Query: Omit<typeof UiQuery, "make"> & { readonly make: typeof makeQuery } = {
	...UiQuery,
	make: makeQuery,
};

/** effect/ui's `Command`, with `make` for a Command the server runs. */
export const Command: Omit<typeof UiCommand, "make"> & { readonly make: typeof makeCommand } = {
	...UiCommand,
	make: makeCommand,
};
