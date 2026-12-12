/**
 * Channels: typed messages the server broadcasts to everyone subscribed, over
 * the Bus. Declared in a module's `api.ts`, beside its `api.server.ts`, so the
 * server serves them and the browser subscribes to them. Browser-safe.
 *
 * ```ts
 * export const OrderChannel = Channel.make("orders/:id", {
 *   messages: OrderUpdate,
 *   access: OrderPolicy.can("view", ({ params }) => Order.find(params.id)),
 * });
 *
 * yield* OrderChannel.broadcast({ id }, OrderUpdate.Shipped({ at }));
 * ```
 */
import { Effect, Predicate, Schema } from "effect";

import { Bus, type BusError } from "../services/bus.ts";
import type { Access, User, UserFor } from "../ui/access.ts";
import type { PresenceChannel, PresenceOptions } from "./presence.ts";

export const ChannelTypeId = "~spacefn/Channel";

/**
 * How a Channel reaches its clients:
 *
 * - `"rpc"`: the Effect RPC stream that live Queries use, for Effect UI Pages;
 * - `"sse"`: a `text/event-stream` GET at {@link CHANNELS_PATH}, for `EventSource`, Datastar and clients that aren't Effect;
 * - `"websocket"`: a WebSocket at {@link CHANNELS_PATH}, both ways: its clients also send `incoming` messages, which `receive` handles.
 */
export type Transport = "rpc" | "sse" | "websocket";

/** Where `"sse"` and `"websocket"` Channels are served: `/_space/channels/<path>?<params>`. */
export const CHANNELS_PATH = "/_space/channels";

/** The largest frame a `"websocket"` Channel takes unless its `maxFrameBytes` says otherwise: 64 KiB. */
export const DEFAULT_MAX_FRAME_BYTES = 64 * 1024;

/** The most `maxFrameBytes` can be, and what the servers refuse above: 1 MiB, the HTTP body cap and a Worker's own. */
export const MAX_FRAME_BYTES = 1024 * 1024;

type Segment<P extends string> = P extends `${infer Head}/${infer Rest}` ? Head | Segment<Rest> : P;
type ParamName<S> = S extends `:${infer Name}` ? Name : never;

/** The params a Channel's path names: `"orders/:id"` has `{ id: string }`. */
export type ParamsOf<Path extends string> = {
	readonly [K in ParamName<Segment<Path>>]: string;
};

/**
 * What a client gets after its connection broke and came back: messages sent
 * in between are lost, so it fetches again what it shows.
 */
export const Reconnected = Schema.TaggedStruct("Reconnected", {
	/** The path of the Channel that reconnected, as declared. */
	channel: Schema.String,
});
export type Reconnected = typeof Reconnected.Type;

/** Who is in a Presence Channel: what reaches a Page when it subscribes, and again after `Reconnected`. */
export const Here = Schema.TaggedStruct("Here", {
	channel: Schema.String,
	members: Schema.Array(Schema.Unknown),
});
/** A member joined a Presence Channel: the first tab of a user who wasn't there. */
export const Joining = Schema.TaggedStruct("Joining", {
	channel: Schema.String,
	member: Schema.Unknown,
});
/** A member left a Presence Channel: the last tab of that user closed, or its server stopped. */
export const Leaving = Schema.TaggedStruct("Leaving", {
	channel: Schema.String,
	member: Schema.Unknown,
});

export interface Here<Member> {
	readonly _tag: "Here";
	readonly channel: string;
	readonly members: ReadonlyArray<Member>;
}
export interface Joining<Member> {
	readonly _tag: "Joining";
	readonly channel: string;
	readonly member: Member;
}
export interface Leaving<Member> {
	readonly _tag: "Leaving";
	readonly channel: string;
	readonly member: Member;
}
/** What a Presence Channel tells its subscribers about its members. */
export type PresenceMessage<Member> = Here<Member> | Joining<Member> | Leaving<Member>;

/**
 * @internal The first element of an `"rpc"` Channel's stream: the
 * subscription is open, and every later broadcast arrives. The client drops it.
 */
export const ChannelOpened = Schema.TaggedStruct("~spacefn/ChannelOpened", {});

/** What the server needs to serve a Channel. */
export interface ChannelInfo {
	readonly path: string;
	readonly transport: Transport;
	/** The path's params, each a string. */
	readonly params: Schema.Top;
	readonly messages: Schema.Top;
	readonly access: Access<any, any>;
	/** A Presence Channel's: what a signed-in user is shown as. */
	readonly member?: (user: User) => unknown;
	/** A `"websocket"` Channel's: what its clients send. */
	readonly incoming?: Schema.Top;
	/** A `"websocket"` Channel's frames: JSON in text frames unless `"binary"`. */
	readonly frames?: Frames;
	/** A `"websocket"` Channel's: what each connection keeps, made when it opens. */
	readonly state?: () => unknown;
	/** A `"websocket"` Channel's, from `Api.handle`: runs once a client's socket opens, before its first message. */
	readonly open?: (context: AnySocketContext) => Effect.Effect<unknown, unknown, any>;
	/** A `"websocket"` Channel's: runs once a client's socket closed. */
	readonly close?: (context: AnySocketContext) => Effect.Effect<unknown, unknown, any>;
	/** A `"websocket"` Channel's: the largest text frame, in bytes, a client may send. */
	readonly maxFrameBytes?: number;
	/** A `"websocket"` Channel's, from `Api.handle`: handles each message a client sends, in order. */
	readonly receive?: (
		message: unknown,
		context: AnySocketContext,
	) => Effect.Effect<unknown, unknown, any>;
}

/**
 * What a `"websocket"` Channel's frames carry: `"json"`, each message's JSON in a
 * text frame, or `"binary"`, bytes as they are in binary frames.
 */
export type Frames = "json" | "binary";

/** One client's connection to a `"websocket"` Channel, as its hooks get it. */
export interface ChannelConnection<Out, State> {
	/** Unique to this connection, on any server. */
	readonly id: string;
	/** This connection's own, made by the Channel's `state` when it opened. */
	readonly state: State;
	/** Sends `message` to this client only. Nothing once it closed. */
	readonly send: (message: Out) => Effect.Effect<void>;
	/** Sends `message` to every other client on these params, on any server. */
	readonly broadcast: (message: Out) => Effect.Effect<void, BusError, Bus>;
	/** Closes this client's socket, with `code` (1000 unless set) and `reason`. */
	readonly close: (code?: number, reason?: string) => Effect.Effect<void>;
}

/** What a `"websocket"` Channel's `open`, `receive` and `close` get, besides the message. */
export interface SocketContext<User, Params, Out, State> {
	readonly user: User;
	readonly params: Params;
	readonly socket: ChannelConnection<Out, State>;
}

/** @internal A socket context, as the server builds it. */
export type AnySocketContext = SocketContext<
	User | undefined,
	Readonly<Record<string, string>>,
	any,
	any
>;

/** @internal Everything a Channel sends: its messages, and a Presence Channel's members. */
export const wireMessages = (info: ChannelInfo): Schema.Top =>
	info.member ? Schema.Union([info.messages, Here, Joining, Leaving]) : info.messages;

export interface Channel<
	Path extends string = string,
	Messages extends Schema.Top = Schema.Top,
	T extends Transport = Transport,
> {
	readonly [ChannelTypeId]: ChannelInfo;
	/** Its name: the path as declared, `"orders/:id"`. */
	readonly path: Path;
	readonly transport: T;
	readonly messages: Messages;
	/**
	 * Sends `message` to everyone subscribed with these params right now, from
	 * any server code. Nothing is stored: who isn't connected misses it.
	 */
	readonly broadcast: (
		params: ParamsOf<Path>,
		message: Messages["Type"],
	) => Effect.Effect<void, BusError, Bus>;
	/**
	 * The URL an `"sse"` or `"websocket"` Channel is served at for these params, for
	 * `EventSource`, Datastar's `@get` or `new WebSocket(new URL(url, location.href))`.
	 */
	readonly url: (params: ParamsOf<Path>) => string;
}

/** Any Channel, as the server and the browser handle them. */
export type AnyChannel = Channel<string, Schema.Top, Transport>;

export interface ChannelOptions<
	Path extends string,
	Messages extends Schema.Top,
	T extends Transport,
> {
	/** What it sends: a Schema, usually a tagged union, each message's `_tag` its SSE event name. */
	readonly messages: Messages;
	/**
	 * Who may subscribe, checked once when they do: a user refused later keeps
	 * the stream until it closes. Its Check gets the params as `payload` and `params`.
	 * `"anyone"` makes the Channel public.
	 */
	readonly access: Access<ParamsOf<Path>, ParamsOf<Path>>;
	/** `"rpc"` (the default) or `"sse"`. */
	readonly transport?: T;
}

/**
 * What runs on a `"websocket"` Channel's sockets: server code, so it goes in
 * `Api.handle` in the `api.server.ts` beside the Channel's `api.ts`, keyed by its path.
 *
 * ```ts
 * export default Api.handle({ "pages/:id": { open: Rooms.welcome, receive: Rooms.handle } });
 * ```
 */
export interface SocketHandlers<User, Params, In, Out, State> {
	/**
	 * Runs once a client's socket opens, before its first message is received:
	 * to send it a welcome with `socket.send`. A failure is logged; the socket stays open.
	 */
	readonly open?: (
		context: SocketContext<User, Params, Out, State>,
	) => Effect.Effect<unknown, unknown, any>;
	/**
	 * Runs for each message a client sends, one at a time in the order they
	 * came, with the App's services. A failure is logged; the socket stays open.
	 */
	readonly receive: (
		message: In,
		context: SocketContext<User, Params, Out, State>,
	) => Effect.Effect<unknown, unknown, any>;
	/** Runs once a client's socket closed, after its last `receive`: to tell the others it left, or to save what it changed. */
	readonly close?: (
		context: SocketContext<User, Params, Out, State>,
	) => Effect.Effect<unknown, unknown, any>;
}

/** A `"websocket"` Channel: also, in the types, what its handlers in `Api.handle` get. */
export interface SocketChannel<
	Path extends string,
	Messages extends Schema.Top,
	Handlers,
> extends Channel<Path, Messages, "websocket"> {
	/** Only in the types: what `Api.handle` takes for it. */
	readonly "~spacefn/Socket": Handlers;
}

/** What every `"websocket"` Channel declares: who may connect, and what each connection keeps. Its handlers are in `api.server.ts`. */
export interface SocketChannelOptions<
	Path extends string,
	A extends Access<ParamsOf<Path>, ParamsOf<Path>>,
	State,
> {
	readonly access: A;
	readonly transport: "websocket";
	/**
	 * The largest frame a client may send, in bytes: {@link DEFAULT_MAX_FRAME_BYTES}
	 * (64 KiB) unless set, at most {@link MAX_FRAME_BYTES} (1 MiB). A larger one closes the socket with 1009.
	 */
	readonly maxFrameBytes?: number;
	/** Makes what each connection keeps, as `socket.state`, when it opens. */
	readonly state?: () => State;
}

/** A `"websocket"` Channel's options: also what its clients send. */
export interface WebSocketChannelOptions<
	Path extends string,
	Messages extends Schema.Top,
	Incoming extends Schema.Top,
	A extends Access<ParamsOf<Path>, ParamsOf<Path>>,
	State = undefined,
> extends SocketChannelOptions<Path, A, State> {
	readonly messages: Messages;
	/** What a client sends, each a text frame of its JSON. One that isn't closes the socket. */
	readonly incoming: Incoming;
	readonly frames?: "json";
}

/**
 * A binary `"websocket"` Channel's options: bytes both ways, in binary frames, for
 * protocols of their own such as Yjs. A text frame closes the socket with 1003.
 */
export interface BinaryChannelOptions<
	Path extends string,
	A extends Access<ParamsOf<Path>, ParamsOf<Path>>,
	State = undefined,
> extends SocketChannelOptions<Path, A, State> {
	readonly frames: "binary";
}

const PARAM = /^:[A-Za-z_][A-Za-z0-9_]*$/;
const SEGMENT = /^[A-Za-z0-9_.~-]+$/;

/** The param names of `path`, or an error naming what's wrong with it. */
export const paramsOfPath = (path: string): readonly string[] => {
	const segments = path.split("/");
	const names: string[] = [];
	for (const segment of segments) {
		if (PARAM.test(segment)) {
			if (names.includes(segment.slice(1)))
				throw new Error(`Channel ${JSON.stringify(path)} names ${segment} twice`);
			names.push(segment.slice(1));
		} else if (!SEGMENT.test(segment))
			throw new Error(
				`Channel ${JSON.stringify(path)}: each segment is a name or a :param, as in "orders/:id"`,
			);
	}
	return names;
};

/** The path with each param filled in. */
export const fillPath = (path: string, params: Readonly<Record<string, string>>): string =>
	path
		.split("/")
		.map((segment) =>
			segment.startsWith(":") ? encodeURIComponent(params[segment.slice(1)] ?? "") : segment,
		)
		.join("/");

/** @internal The Bus topic of a Channel's params. */
export const channelTopic = (path: string, params: Readonly<Record<string, string>>): string =>
	`channel:${fillPath(path, params)}`;

/** @internal The RPC of an `"rpc"` Channel. */
export const channelRpc = (path: string) => `channel:${path}`;

/** @internal A message as the Bus carries it: its encoded JSON. */
export const messageCodec = (messages: Schema.Top) =>
	Schema.fromJsonString(Schema.toCodecJson(messages)) as unknown as Schema.Codec<unknown, string>;

/**
 * A Channel at `path`, whose `:params` pick who hears a broadcast: a page
 * subscribed to `orders/42` gets what's broadcast to `{ id: "42" }`. With
 * `presence`, its subscribers see each other: see {@link PresenceOptions}.
 */
export const make: {
	<
		const Path extends string,
		Member,
		Messages extends Schema.Top = typeof Schema.Never,
		T extends "rpc" | "sse" = "rpc",
	>(
		path: Path,
		options: PresenceOptions<Path, Member, Messages, T>,
	): PresenceChannel<Path, Member, Messages, T>;
	<const Path extends string, A extends Access<ParamsOf<Path>, ParamsOf<Path>>, State = undefined>(
		path: Path,
		options: BinaryChannelOptions<Path, A, State>,
	): SocketChannel<
		Path,
		typeof Schema.Uint8Array,
		SocketHandlers<UserFor<A>, ParamsOf<Path>, Uint8Array, Uint8Array, State>
	>;
	<
		const Path extends string,
		Messages extends Schema.Top,
		Incoming extends Schema.Top,
		A extends Access<ParamsOf<Path>, ParamsOf<Path>>,
		State = undefined,
	>(
		path: Path,
		options: WebSocketChannelOptions<Path, Messages, Incoming, A, State>,
	): SocketChannel<
		Path,
		Messages,
		SocketHandlers<UserFor<A>, ParamsOf<Path>, Incoming["Type"], Messages["Type"], State>
	>;
	<const Path extends string, Messages extends Schema.Top, T extends "rpc" | "sse" = "rpc">(
		path: Path,
		options: ChannelOptions<Path, Messages, T>,
	): Channel<Path, Messages, T>;
} = (
	path: string,
	options: Omit<ChannelOptions<string, Schema.Top, Transport>, "messages"> & {
		readonly messages?: Schema.Top;
		readonly presence?: (user: User) => unknown;
	},
) => {
	const member = options.presence;
	const binary = (options as { readonly frames?: Frames }).frames === "binary";
	const messages = binary ? Schema.Uint8Array : (options.messages ?? Schema.Never);
	const names = paramsOfPath(path);
	const transport = options.transport ?? "rpc";
	if (member && transport === "websocket")
		throw new Error('A Presence Channel is "rpc" or "sse", not "websocket"');
	const encode = Schema.encodeEffect(messageCodec(messages));
	const info: ChannelInfo = {
		path,
		transport,
		params: Schema.Struct(Object.fromEntries(names.map((name) => [name, Schema.String]))),
		messages,
		access: options.access as Access<any, any>,
		...(member ? { member } : {}),
		...socketOptions(options),
	};
	const fields = (params: Readonly<Record<string, string>>) => params;
	return {
		[ChannelTypeId]: info,
		path,
		transport,
		messages,
		...(member ? { members: Schema.Array(Schema.Unknown) } : {}),
		broadcast: (params, message) =>
			encode(message).pipe(
				Effect.orDie,
				Effect.flatMap((json) => Bus.publish(channelTopic(path, fields(params)), json)),
			),
		url: (params) => {
			const query = new URLSearchParams(fields(params)).toString();
			return `${CHANNELS_PATH}/${path}${query ? `?${query}` : ""}`;
		},
	} satisfies Channel & { readonly members?: Schema.Top } as never;
};

const socketOptions = (
	options: object,
): Pick<ChannelInfo, "incoming" | "maxFrameBytes" | "frames" | "state"> => {
	const {
		frames,
		state,
		maxFrameBytes = DEFAULT_MAX_FRAME_BYTES,
	} = options as Partial<SocketChannelOptions<string, "anyone", unknown>> & {
		readonly frames?: Frames;
	};
	if ((options as { readonly transport?: Transport }).transport !== "websocket") return {};
	if (["open", "receive", "close"].some((hook) => hook in options))
		throw new Error(
			'A "websocket" Channel\'s open, receive and close are server code: give them in Api.handle in the api.server.ts beside it, keyed by its path',
		);
	const binary = frames === "binary";
	const incoming = binary ? Schema.Uint8Array : (options as { incoming?: Schema.Top }).incoming;
	if (!incoming) throw new Error('A "websocket" Channel needs incoming');
	if (!Number.isInteger(maxFrameBytes) || maxFrameBytes < 1 || maxFrameBytes > MAX_FRAME_BYTES)
		throw new Error(
			`A "websocket" Channel's maxFrameBytes is a whole number from 1 to ${MAX_FRAME_BYTES}`,
		);
	return {
		incoming,
		maxFrameBytes,
		...(binary ? { frames } : {}),
		...(state ? { state } : {}),
	};
};

/** The Channel `value` is, if it is one. */
export const channelInfo = (value: unknown): ChannelInfo | undefined =>
	Predicate.hasProperty(value, ChannelTypeId) ? (value[ChannelTypeId] as ChannelInfo) : undefined;

/** The Channels the shared modules export, each once, by path. Two with one path is an error. */
export const channelsOf = (
	modules: readonly Readonly<Record<string, unknown>>[],
): readonly ChannelInfo[] => {
	const byPath = new Map<string, ChannelInfo>();
	for (const module of modules)
		for (const value of Object.values(module)) {
			const info = channelInfo(value);
			if (!info) continue;
			const known = byPath.get(info.path);
			if (known && known !== info)
				throw new Error(`Two Channels are named ${JSON.stringify(info.path)}`);
			byPath.set(info.path, info);
		}
	return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path, "en"));
};
