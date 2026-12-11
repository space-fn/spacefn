/**
 * Server Queries and Commands over RPC: a module's `api.ts` declares them
 * with `Query.make` and `Command.make`, and the `api.server.ts` beside it
 * implements them with `Api.handle`. The browser gets Layers that call them
 * over effect/rpc at {@link RPC_PATH}.
 */
import { Context, Effect, Layer, Predicate, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Rpc, RpcClient, RpcGroup, RpcSerialization } from "effect/rpc";
import { Component } from "effect/ui";

import { Forbidden, NotFound, Unauthorized } from "../http/errors.ts";
import {
	ChannelOpened,
	channelRpc,
	channelsOf,
	wireMessages,
	type ChannelInfo,
} from "../realtime/channel.ts";
import { ChannelClient, rpcChannelClient } from "../realtime/client.ts";
import { apiInfo, fieldErrorsOf, type ApiInfo } from "./define.ts";

/** Where the browser calls the server's Queries and Commands. */
export const RPC_PATH = "/__space/rpc";

/** A shared module: its exports, some of them Queries and Commands. */
export type ApiModule = Readonly<Record<string, unknown>>;

/** A Query or Command the server implements. */
export interface ApiService {
	/** Its name, and the RPC's tag. */
	readonly key: string;
	readonly tag: Context.Key<any, (payload: unknown) => Effect.Effect<unknown, unknown>>;
	readonly info: ApiInfo;
	readonly success: Schema.Top;
	/** Every error the page may see: the declared ones, and `FieldErrors` for a Command. */
	readonly error: Schema.Top;
	/** A Command without `success`: what its handler returns isn't sent. */
	readonly silent: boolean;
	/** A live Query: its RPC streams a result per run. */
	readonly live: boolean;
	readonly toLayer: (run: (payload: unknown) => unknown) => Layer.Layer<any>;
}

const asService = (value: unknown): ApiService | undefined => {
	const info = apiInfo(value);
	if (!info || typeof value !== "function") return undefined;
	const service = value as unknown as {
		readonly key: string;
		readonly success: Schema.Top;
		readonly error: Schema.Top;
		readonly toLayer: (run: unknown) => Layer.Layer<any>;
	};
	const silent = info.kind === "command" && service.success === (Component.Noop as unknown);
	return {
		key: service.key,
		tag: value as unknown as ApiService["tag"],
		info,
		success: silent ? Schema.Void : service.success,
		error: service.error,
		silent,
		live: info.refreshOn !== undefined,
		toLayer: (run) => service.toLayer(run),
	};
};

/** The Queries and Commands the shared modules export, and the Commands' prechecks, each once, by name. */
export const apiServices = (modules: readonly ApiModule[]): readonly ApiService[] => {
	const byKey = new Map<string, ApiService>();
	const found = (value: unknown) =>
		Predicate.hasProperty(value, "precheck") ? [value, value.precheck] : [value];
	for (const module of modules)
		for (const value of Object.values(module).flatMap(found)) {
			const service = asService(value);
			if (!service) continue;
			const known = byKey.get(service.key);
			if (known && known.tag !== service.tag)
				throw new Error(`Two Queries or Commands are named ${JSON.stringify(service.key)}`);
			byKey.set(service.key, service);
		}
	return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key, "en"));
};

/** What subscribing to a Channel can fail with: its `access`. */
export const ChannelRefused = Schema.Union([Unauthorized, Forbidden, NotFound]);

/**
 * One RPC per service, named by its key, and a stream per `"rpc"` Channel. A
 * Command's payload travels as the encoded JSON its schema made, so the
 * server decodes it itself and answers a bad one with `FieldErrors`.
 */
export const apiGroup = (
	services: readonly ApiService[],
	channels: readonly ChannelInfo[] = [],
): RpcGroup.RpcGroup<Rpc.Any> =>
	RpcGroup.make(
		...services.map((service) =>
			Rpc.make(service.key, {
				payload: service.info.kind === "command" ? Schema.Unknown : service.info.payload,
				success: service.success,
				error: service.error,
				...(service.live ? { stream: true } : {}),
			}),
		),
		...rpcChannels(channels).map((info) =>
			Rpc.make(channelRpc(info.path), {
				payload: info.params,
				success: Schema.Union([ChannelOpened, wireMessages(info)]),
				error: ChannelRefused,
				stream: true,
			}),
		),
	) as unknown as RpcGroup.RpcGroup<Rpc.Any>;

/** The Channels served over RPC. */
export const rpcChannels = (channels: readonly ChannelInfo[]) =>
	channels.filter((info) => info.transport === "rpc");

const isClientError = (error: unknown) => Predicate.isTagged(error, "RpcClientError");

type FlatClient = (tag: string, payload: unknown) => any;

/**
 * A service's browser implementation: the RPC, with a broken connection as a
 * defect. A Query's defect from the server, an error its handler doesn't
 * declare, is a failure, so the Query's result fails and the Page keeps drawing.
 */
export const remote = (client: FlatClient, service: ApiService) => (payload: unknown) => {
	if (service.live)
		return Stream.catchIf(
			Stream.catchDefect(
				client(service.key, payload) as Stream.Stream<unknown, unknown>,
				Stream.fail,
			),
			isClientError,
			(e) => Stream.die(e),
		);
	const send = (sent: unknown, query: boolean) =>
		Effect.catchIf(
			query
				? Effect.catchDefect(client(service.key, sent), Effect.fail)
				: client(service.key, sent),
			isClientError,
			(e) => Effect.die(e),
		);
	if (service.info.kind === "query") return send(payload, true);
	// Checked here first, so a bad form fails without a round trip.
	return Effect.flatMap(encodeCommand(service, payload), (sent) => send(sent, false));
};

/** `value` as JSON carries it: object keys holding `undefined` left out. */
const withoutUndefined = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(withoutUndefined);
	if (!Predicate.isObject(value) || Object.getPrototypeOf(value) !== Object.prototype) return value;
	return Object.fromEntries(
		Object.entries(value).flatMap(([key, field]) =>
			field === undefined ? [] : [[key, withoutUndefined(field)]],
		),
	);
};

/**
 * A Command's payload, encoded by its schema as the server decodes it. An
 * optional field given as `undefined` is left out, as JSON can't carry it.
 */
export const encodeCommand = (service: ApiService, payload: unknown) =>
	Schema.encodeUnknownEffect(service.info.payload as Schema.Codec<unknown, unknown>)(payload).pipe(
		Effect.map(withoutUndefined),
		Effect.mapError(fieldErrorsOf),
	);

/**
 * The RPC client's transport to `url`, exactly: Effect's adds a slash to the end of it,
 * which the server would answer with a redirect to the path without.
 */
export const rpcProtocol = (url: string) =>
	RpcClient.layerProtocolHttp({
		url,
		transformClient: HttpClient.mapRequest(HttpClientRequest.setUrl(url)),
	});

/**
 * The browser's Layer for the shared modules' services, each calling the
 * server at {@link RPC_PATH}, and the {@link ChannelClient} their `"rpc"`
 * Channels stream through.
 */
export const apiClient = (modules: readonly ApiModule[]): Layer.Layer<any> => {
	const services = apiServices(modules);
	const channels = rpcChannels(channelsOf(modules));
	if (services.length === 0 && channels.length === 0) return Layer.empty as Layer.Layer<any>;
	return Layer.unwrap(
		Effect.map(RpcClient.make(apiGroup(services, channels), { flatten: true }), (client) =>
			Layer.mergeAll(
				Layer.succeed(ChannelClient, rpcChannelClient(client as unknown as FlatClient)),
				...services.map((service) =>
					service.toLayer(remote(client as unknown as FlatClient, service)),
				),
			),
		),
	).pipe(
		Layer.provide(rpcProtocol(RPC_PATH)),
		Layer.provide([RpcSerialization.layerNdjson, FetchHttpClient.layer]),
	) as Layer.Layer<any>;
};
