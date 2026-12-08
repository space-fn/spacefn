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
import type { Access } from "../ui/access.ts";

export const ChannelTypeId = "~spacefn/Channel";

/**
 * How a Channel reaches its clients:
 *
 * - `"rpc"`: the Effect RPC stream that live Queries use, for Effect UI Pages;
 * - `"sse"`: a `text/event-stream` GET at {@link CHANNELS_PATH}, for `EventSource`, Datastar and clients that aren't Effect.
 */
export type Transport = "rpc" | "sse";

/** Where an `"sse"` Channel is served: `/_space/channels/<path>?<params>`. */
export const CHANNELS_PATH = "/_space/channels";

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
}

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
	/** The URL an `"sse"` Channel is served at for these params, for `EventSource` or Datastar's `@get`. */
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
 * subscribed to `orders/42` gets what's broadcast to `{ id: "42" }`.
 */
export const make = <
	const Path extends string,
	Messages extends Schema.Top,
	T extends Transport = "rpc",
>(
	path: Path,
	options: ChannelOptions<Path, Messages, T>,
): Channel<Path, Messages, T> => {
	const names = paramsOfPath(path);
	const transport = (options.transport ?? "rpc") as T;
	const encode = Schema.encodeEffect(messageCodec(options.messages));
	const info: ChannelInfo = {
		path,
		transport,
		params: Schema.Struct(Object.fromEntries(names.map((name) => [name, Schema.String]))),
		messages: options.messages,
		access: options.access as Access<any, any>,
	};
	const fields = (params: ParamsOf<Path>) => params as Readonly<Record<string, string>>;
	return {
		[ChannelTypeId]: info,
		path,
		transport,
		messages: options.messages,
		broadcast: (params, message) =>
			encode(message).pipe(
				Effect.orDie,
				Effect.flatMap((json) => Bus.publish(channelTopic(path, fields(params)), json)),
			),
		url: (params) => {
			const query = new URLSearchParams(fields(params)).toString();
			return `${CHANNELS_PATH}/${path}${query ? `?${query}` : ""}`;
		},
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
