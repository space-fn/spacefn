import { ByteSize, Cause, Context, Effect, Layer, Option, Predicate, Schema, Stream } from "effect";
import {
	Headers,
	HttpIncomingMessage,
	HttpRouter,
	HttpServerError,
	HttpServerRequest,
	type HttpServerResponse,
} from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";

import {
	ChannelOpened,
	channelRpc,
	channelsOf,
	messageCodec,
	wireMessages,
	type ChannelInfo,
} from "../realtime/channel.ts";
import { openChannel } from "../realtime/subscribe.ts";
import { Bus } from "../services/bus.ts";
import type { UserFor } from "../ui/access.ts";
import {
	apiGroup,
	apiServices,
	RPC_PATH,
	rpcChannels,
	type ApiModule,
	type ApiService,
} from "../ui/api.ts";
import { fieldErrorsOf } from "../ui/define.ts";
import { checkAccess } from "./access.ts";
import { MiB } from "./body.ts";
import { PayloadTooLarge, SpaceError } from "./errors.ts";
import { handleErrors } from "./respond.ts";

/**
 * Every Query and Command of the app, by name. `space gen` fills it from the
 * `api.ts` files, so `Api.handle` checks each handler against its declaration.
 */
// oxlint-disable-next-line no-empty-interface
export interface ApiRegistry {}

/** The Queries and Commands a module exports, by name, and its `"websocket"` Channels, by path. */
export type ApiOf<M> = {
	readonly [
		K in keyof M as M[K] extends {
			readonly "~spacefn/Api": unknown;
			readonly key: infer Name extends string;
		}
			? Name
			: M[K] extends {
						readonly "~spacefn/Socket": unknown;
						readonly path: infer Path extends string;
				  }
				? Path
				: never
	]: M[K];
};

/** What a handler gets beside the payload, for a Query or Command whose `access` is `A`. */
export interface HandlerContext<A = unknown> {
	/** The signed-in user; set whenever `access` required one. */
	readonly user: UserFor<A>;
}

type Implementation<S> = S extends { toLayer(build: infer B): unknown }
	? Extract<B, (...args: any) => any>
	: never;

type Handler<S, P, A> = (
	payload: P,
	context: HandlerContext<S extends { readonly access: infer Ac } ? Ac : unknown>,
) => Effect.Effect<A, unknown, any>;

/**
 * A handler for a Query or Command: its payload in, its success out. It may
 * fail with anything: its declared errors reach the page, the rest are defects.
 * A live Query's handler is an Effect too, run again on each of its Events.
 */
export type HandlerOf<S> = S extends { readonly "~spacefn/Socket": infer Handlers }
	? Handlers
	: Implementation<S> extends (payload: infer P) => Effect.Effect<infer A, any, any>
		? S extends { readonly precheck: unknown }
			? Handler<S, P, A> | WithPrecheck<S, P, A>
			: Handler<S, P, A>
		: Implementation<S> extends (payload: infer P) => Stream.Stream<infer A, any, any>
			? Handler<S, P, A>
			: never;

/**
 * What a Command's precheck finds wrong with the fields it was sent, each
 * already decoded: messages per field. It may read, never write: it runs as
 * the user types.
 */
export type PrecheckHandler<S, P> = (
	payload: Partial<P>,
	context: HandlerContext<S extends { readonly access: infer Ac } ? Ac : unknown>,
) => Effect.Effect<{ readonly [K in keyof P]?: ReadonlyArray<string> }, unknown, any>;

/** A Command made with `precheck: true`: its handler, and what its precheck checks beyond the schema. */
export interface WithPrecheck<S, P, A> {
	readonly handle: Handler<S, P, A>;
	readonly precheck: PrecheckHandler<S, P>;
}

export type Handlers = { readonly [K in keyof ApiRegistry]?: HandlerOf<ApiRegistry[K]> };

const HandlersTypeId = "~spacefn/ApiHandlers";

export interface ApiHandlers<out R = any> {
	readonly [HandlersTypeId]: Readonly<Record<string, AnyEntry>>;
	/** What the handlers need, for `App.make`'s check of `uses`; only in the types. */
	readonly "~requirements"?: R;
}

/** What a set of handlers needs. */
export type HandlersRequirements<H> = {
	[K in keyof H]-?: RequirementsOf<H[K]>;
}[keyof H];

type RequirementsOf<F> = F extends (...args: any) => Effect.Effect<any, any, infer R>
	? R
	: F extends { readonly handle: infer Handle; readonly precheck: infer Pre }
		? RequirementsOf<Handle> | RequirementsOf<Pre>
		: F extends { readonly receive: infer Receive }
			? | RequirementsOf<Receive>
				| RequirementsOf<F extends { readonly open?: infer Open } ? Open : never>
				| RequirementsOf<F extends { readonly close?: infer Close } ? Close : never>
			: never;

type AnyHandler = (payload: unknown, context: HandlerContext) => Effect.Effect<unknown, unknown>;
type AnyEntry =
	| AnyHandler
	| { readonly handle: AnyHandler; readonly precheck: AnyHandler }
	| Pick<ChannelInfo, "open" | "receive" | "close">;

/**
 * Implements the Queries and Commands of the `api.ts` beside it, by name, and
 * runs its `"websocket"` Channels, by path: the default export of an
 * `api.server.ts`. Handlers run on the server, after `access`, with the App's services.
 *
 * ```ts
 * export default Api.handle({
 * 	ListShops: () => Shops.list,
 * 	CreateShop: Shops.create,
 * 	"pages/:id": { open: Rooms.welcome, receive: Rooms.handle, close: Rooms.leave },
 * });
 * ```
 */
const handle = <const H extends Handlers>(handlers: H): ApiHandlers<HandlersRequirements<H>> => ({
	[HandlersTypeId]: handlers as unknown as Record<string, AnyEntry>,
});

export const Api = { handle } as const;

const apiError = (message: string, hint: string, file?: string) =>
	new SpaceError({ code: "UI_API", message, hint, ...(file ? { file } : {}) });

/** One `api.ts` and the default export of the `api.server.ts` beside it. */
export interface ApiPair {
	readonly shared: ApiModule;
	readonly server: unknown;
	readonly file?: string;
}

/** The server's Queries and Commands: each checks `access`, runs its handler and keeps only declared errors. */
export interface BuiltApi {
	readonly services: readonly ApiService[];
	/** Each service's implementation, for the server's renders and Endpoints. */
	readonly context: Context.Context<never>;
	/** The Channels the `api.ts` files declare, each with its subscribers' stream. */
	readonly channels: readonly BuiltChannel[];
}

/** A Channel the server serves: `open` checks `access` as the request's user, then streams its messages. */
export interface BuiltChannel {
	readonly info: ChannelInfo;
	readonly open: (
		params: Readonly<Record<string, string>>,
	) => Stream.Stream<unknown, unknown, HttpServerRequest.HttpServerRequest>;
}

const builtChannel = (info: ChannelInfo, services: Context.Context<never>): BuiltChannel => {
	const decode = Schema.decodeEffect(messageCodec(wireMessages(info)));
	return {
		info,
		open: (params) =>
			Stream.unwrap(
				Effect.map(openChannel(info, params), (messages) =>
					messages.pipe(
						// A message that no longer decodes was broadcast by another version: skipped.
						Stream.mapEffect((json) => Effect.option(decode(json))),
						Stream.filter(Option.isSome),
						Stream.map((message): unknown => message.value),
						// Admitted and subscribed by now: every later broadcast arrives.
						Stream.prepend([ChannelOpened.make({})]),
					),
				),
			).pipe(
				Stream.updateContext((context: Context.Context<any>) => Context.merge(services, context)),
			) as unknown as Stream.Stream<unknown, unknown, HttpServerRequest.HttpServerRequest>,
	};
};

const refused = (error: unknown) =>
	Predicate.isTagged(error, "Unauthorized") ||
	Predicate.isTagged(error, "Forbidden") ||
	Predicate.isTagged(error, "NotFound");

/** A Query, Command or live Query's implementation: a live Query's is a Stream. */
type ApiImplementation = (
	payload: unknown,
) => Effect.Effect<unknown, unknown> | Stream.Stream<unknown, unknown>;

const run = (
	service: ApiService,
	handler: AnyHandler,
	services: Context.Context<never>,
): ApiImplementation => {
	const declared = Schema.is(service.error);
	const withServices = (context: Context.Context<never>) => Context.merge(services, context);
	// Access keeps its 401, 403 or 404 for the server's own renders and Endpoints; RPC makes it a defect.
	const keepDeclared = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
		effect.pipe(
			Effect.catch((error) =>
				declared(error) || refused(error) ? Effect.fail(error) : Effect.die(error),
			),
		);
	const once = (payload: unknown) =>
		keepDeclared(
			Effect.gen(function* () {
				const user = yield* checkAccess(service.info.access, payload);
				return yield* handler(payload, { user });
			}),
		);
	const refreshOn = service.info.refreshOn;
	if (!refreshOn) return (payload) => once(payload).pipe(Effect.updateContext(withServices));
	// A per-caller `refreshOn` picks its topics once, from the user that passed `access`.
	const topicsFor = (payload: unknown) =>
		typeof refreshOn === "function"
			? keepDeclared(
					Effect.map(checkAccess(service.info.access, payload), (user) =>
						refreshOn({ user, payload }),
					),
				)
			: Effect.succeed(refreshOn);
	// Each run checks `access` again: a user signed out or refused since stops seeing it.
	return (payload) =>
		Stream.unwrap(
			Effect.gen(function* () {
				const bus = yield* Effect.serviceOption(Bus);
				if (Option.isNone(bus)) return Stream.fromEffect(once(payload));
				const topics = yield* topicsFor(payload);
				return Bus.watch(topics, once(payload)).pipe(
					Stream.catchIf(
						(error) => Predicate.isTagged(error, "BusError"),
						(error) => Stream.die(error),
					),
					Stream.provideService(Bus, bus.value),
				);
			}),
		).pipe(Stream.updateContext(withServices));
};

/**
 * A precheck's handler: decodes each field it was sent with the Command's
 * schema, then asks the Command's own precheck about the fields that passed.
 */
const precheckHandler =
	(command: ApiService, precheck: AnyHandler | undefined): AnyHandler =>
	(payload, context) =>
		Effect.gen(function* () {
			const fields = (command.info.payload as unknown as { readonly fields: Schema.Struct.Fields })
				.fields;
			const errors: Record<string, string[]> = {};
			const passed: Record<string, unknown> = {};
			for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
				const field = fields[key];
				if (!field) continue;
				const decoded = yield* Effect.exit(
					Schema.decodeUnknownEffect(
						Schema.Struct({ [key]: field }) as unknown as Schema.Codec<unknown>,
					)({
						[key]: value,
					}),
				);
				if (decoded._tag === "Success")
					passed[key] = (decoded.value as Record<string, unknown>)[key];
				else
					for (const [name, messages] of Object.entries(
						fieldErrorsOf(Cause.squash(decoded.cause) as Schema.SchemaError).fields,
					))
						(errors[name] ??= []).push(...messages);
				errors[key] ??= [];
			}
			if (precheck)
				for (const [key, messages] of Object.entries(
					(yield* precheck(passed, context)) as Record<string, readonly string[]>,
				))
					(errors[key] ??= []).push(...messages);
			return errors;
		});

/** One result of an implementation: a live Query's first. */
export const firstOf = (
	result: Effect.Effect<unknown, unknown> | Stream.Stream<unknown, unknown>,
): Effect.Effect<unknown, unknown> =>
	Stream.isStream(result)
		? Effect.flatMap(Stream.runHead(result), (first) =>
				Option.isSome(first)
					? Effect.succeed(first.value)
					: Effect.die("A live Query ended without a result"),
			)
		: result;

/**
 * Pairs every declared Query and Command with its handler. A handler for
 * something undeclared, two for one name, or none at all fails at startup.
 */
export const buildApi = (
	pairs: readonly ApiPair[],
	services: Context.Context<never>,
): Effect.Effect<BuiltApi, SpaceError> =>
	Effect.gen(function* () {
		const declared = yield* Effect.try({
			try: () => apiServices(pairs.map((pair) => pair.shared)),
			catch: (cause) => apiError(String((cause as Error).message), "Rename one of them."),
		});
		const channels = yield* Effect.try({
			try: () => channelsOf(pairs.map((pair) => pair.shared)),
			catch: (cause) => apiError(String((cause as Error).message), "Give each its own path."),
		});
		const byKey = new Map(declared.map((service) => [service.key, service]));
		const sockets = new Map(
			channels.filter((info) => info.transport === "websocket").map((info) => [info.path, info]),
		);
		const socketHandlers = new Map<string, Pick<ChannelInfo, "open" | "receive" | "close">>();
		const handlers = new Map<string, AnyHandler>();
		const prechecks = new Map<string, AnyHandler>();
		for (const pair of pairs) {
			if (!Predicate.hasProperty(pair.server, HandlersTypeId))
				return yield* apiError(
					"The default export is not Api.handle(...)",
					"Export the handlers with: export default Api.handle({ Name: (payload) => ... })",
					pair.file,
				);
			for (const [key, entry] of Object.entries(
				pair.server[HandlersTypeId] as Record<string, AnyEntry>,
			)) {
				if (sockets.has(key)) {
					if (socketHandlers.has(key))
						return yield* apiError(`Two handlers for ${key}`, "Keep one.", pair.file);
					if (!Predicate.hasProperty(entry, "receive") || typeof entry.receive !== "function")
						return yield* apiError(
							`The websocket Channel ${key} has no receive`,
							`Give it as { receive: (message, { socket }) => ... }, with open and close if it needs them.`,
							pair.file,
						);
					socketHandlers.set(key, entry as Pick<ChannelInfo, "open" | "receive" | "close">);
					continue;
				}
				if (!byKey.has(key))
					return yield* apiError(
						`${key} is not a Query, Command or websocket Channel of the api.ts beside it`,
						"Declare it with Query.make, Command.make or Channel.make, or remove its handler.",
						pair.file,
					);
				if (handlers.has(key))
					return yield* apiError(`Two handlers for ${key}`, "Keep one.", pair.file);
				if (typeof entry === "function") handlers.set(key, entry);
				else if (Predicate.hasProperty(entry, "handle")) {
					if (!Predicate.hasProperty(byKey.get(key)!.tag, "precheck"))
						return yield* apiError(
							`${key} has a precheck, but no precheck: true`,
							"Add precheck: true to its Command.make, or pass just the handler.",
							pair.file,
						);
					handlers.set(key, entry.handle);
					prechecks.set(key, entry.precheck);
				}
			}
		}
		for (const service of declared) {
			const of = service.info.precheckOf;
			if (of) handlers.set(service.key, precheckHandler(byKey.get(of)!, prechecks.get(of)));
		}
		const missing = [
			...declared.filter((service) => !handlers.has(service.key)).map((service) => service.key),
			...[...sockets.keys()].filter((path) => !socketHandlers.has(path)),
		];
		if (missing.length > 0)
			return yield* apiError(
				`No api.server.ts handles ${missing.join(", ")}`,
				"Each Query, Command and websocket Channel an api.ts declares needs its handler in Api.handle in the api.server.ts beside it.",
			);
		let context = Context.empty() as Context.Context<never>;
		for (const service of declared)
			context = Context.add(
				context,
				service.tag as Context.Key<never, unknown>,
				run(service, handlers.get(service.key)!, services),
			);
		return {
			services: declared,
			context,
			channels: channels.map((info) => {
				const hooks = socketHandlers.get(info.path);
				return builtChannel(
					hooks && info.transport === "websocket"
						? {
								...info,
								receive: hooks.receive as NonNullable<ChannelInfo["receive"]>,
								...(hooks.open ? { open: hooks.open } : {}),
								...(hooks.close ? { close: hooks.close } : {}),
							}
						: info,
					services,
				);
			}),
		};
	});

/**
 * Carries the HTTP request's address to the RPC handlers, which only get
 * headers. The name is random per process, so a client can't send it; drawn
 * on first use, since Workers refuse random values at startup.
 */
let addressHeader: string | undefined;
const ADDRESS_HEADER = () => (addressHeader ??= `x-space-address-${crypto.randomUUID()}`);

/** A request carrying the RPC call's headers and the client's address, so `access` and `Input.clientAddress` work. */
const requestFrom = (headers: Readonly<Record<string, string>>) => {
	const { [ADDRESS_HEADER()]: address, ...rest } = headers;
	return HttpServerRequest.fromWeb(
		new Request(`http://localhost${RPC_PATH}`, { method: "POST", headers: rest }),
	).modify({ remoteAddress: Option.fromUndefinedOr(address) });
};

/** Puts the request's address in {@link ADDRESS_HEADER} for {@link requestFrom}. */
const withAddress = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	Effect.updateService(effect, HttpServerRequest.HttpServerRequest, (request) =>
		Option.match(request.remoteAddress, {
			onNone: () => request,
			onSome: (address) =>
				request.modify({ headers: Headers.set(request.headers, ADDRESS_HEADER(), address) }),
		}),
	);

/** The RPC handler of one service: decodes a Command's payload, then runs it as the request's user. */
const rpcHandler =
	(service: ApiService, implementation: ApiImplementation) =>
	(payload: unknown, options: { readonly headers: Readonly<Record<string, string>> }) => {
		const request = requestFrom(options.headers);
		if (service.live) {
			const declared = Schema.is(service.error);
			return (implementation(payload) as Stream.Stream<unknown, unknown>).pipe(
				Stream.catchIf(
					(error) => !declared(error),
					(error) => Stream.die(error),
				),
				Stream.provideService(HttpServerRequest.HttpServerRequest, request),
			);
		}
		const decoded =
			service.info.kind === "command"
				? Schema.decodeUnknownEffect(service.info.payload as Schema.Codec<unknown, unknown>)(
						payload,
					).pipe(Effect.mapError(fieldErrorsOf))
				: Effect.succeed(payload);
		const declared = Schema.is(service.error);
		const span = `${service.info.kind === "command" ? "Command" : "Query"} ${service.key}`;
		return decoded.pipe(
			Effect.flatMap((decoded) => implementation(decoded) as Effect.Effect<unknown, unknown>),
			Effect.catch((error) => (declared(error) ? Effect.fail(error) : Effect.die(error))),
			service.silent ? Effect.asVoid : (effect) => effect,
			Effect.withSpan(span),
			Effect.provideService(HttpServerRequest.HttpServerRequest, request),
		);
	};

/** The RPC handler of an `"rpc"` Channel: its stream, as the request's user. */
const channelHandler =
	(channel: BuiltChannel) =>
	(params: unknown, options: { readonly headers: Readonly<Record<string, string>> }) =>
		channel.open(params as Readonly<Record<string, string>>).pipe(
			Stream.catchIf(
				(error) => !refused(error),
				(error) => Stream.die(error),
			),
			Stream.provideService(HttpServerRequest.HttpServerRequest, requestFrom(options.headers)),
			Stream.withSpan(`Channel ${channel.info.path}`),
		);

/** The largest RPC request: a batch of calls with their payloads. Files go through Endpoints. */
export const RPC_MAX_BYTES = MiB;

/** Reads the RPC body up to {@link RPC_MAX_BYTES}; a larger one is a 413, before any handler runs. */
const withBodyLimit = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		if (Number(request.headers["content-length"] ?? 0) > RPC_MAX_BYTES)
			return yield* new PayloadTooLarge({ limitBytes: RPC_MAX_BYTES });
		return yield* effect;
	}).pipe(
		Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(RPC_MAX_BYTES)),
		// The RPC server reads the body with orDie, so the breach arrives as a defect.
		Effect.catchDefect((defect) =>
			HttpServerError.isHttpServerError(defect) &&
			defect.reason._tag === "RequestParseError" &&
			defect.reason.reason === "BodyTooLarge"
				? Effect.fail(new PayloadTooLarge({ limitBytes: RPC_MAX_BYTES }))
				: Effect.die(defect),
		),
	);

/** Registers the RPC route the browser calls the Queries and Commands through. */
export const serveRpc = (api: BuiltApi) =>
	Effect.gen(function* () {
		const channels = rpcChannels(api.channels.map((channel) => channel.info));
		if (api.services.length === 0 && channels.length === 0) return;
		const group = apiGroup(api.services, channels);
		const implementations = api.context as Context.Context<any>;
		const handlers = yield* Layer.build(
			group.toLayer(
				Object.fromEntries([
					...api.services.map((service) => [
						service.key,
						rpcHandler(service, Context.get(implementations, service.tag)),
					]),
					...api.channels
						.filter((channel) => channel.info.transport === "rpc")
						.map((channel) => [channel.info.path, channelHandler(channel)] as const)
						.map(([path, handler]) => [channelRpc(path), handler]),
				]) as never,
			),
		);
		const http = yield* RpcServer.toHttpEffect(group).pipe(
			Effect.provideContext(
				Context.merge(
					handlers,
					Context.make(RpcSerialization.RpcSerialization, RpcSerialization.ndjson),
				),
			),
		);
		const router = yield* HttpRouter.HttpRouter;
		yield* router.add(
			"POST",
			RPC_PATH,
			handleErrors(
				withBodyLimit(withAddress(http)) as Effect.Effect<
					HttpServerResponse.HttpServerResponse,
					never,
					HttpServerRequest.HttpServerRequest
				>,
			),
		);
	});
