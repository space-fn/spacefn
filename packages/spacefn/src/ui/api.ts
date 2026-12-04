/**
 * Server queries and commands: a shared file declares `Query.Service` and
 * `Command.Service` classes, and the `*.server.ts` file beside it implements
 * them. The server provides the implementations; the browser gets Layers that
 * call them over effect/rpc at {@link RPC_PATH}.
 */
import { Context, Effect, Layer, Predicate, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Rpc, RpcClient, RpcGroup, RpcSerialization } from "effect/rpc";
import { Command, Component, Query } from "effect/ui";

/** Where the browser calls the server's queries and commands. */
export const RPC_PATH = "/__space/rpc";

/** A shared module: its exports, some of them Query and Command services. */
export type ApiModule = Readonly<Record<string, unknown>>;

/** A Query or Command service the server implements. */
export interface ApiService {
	/** Its service key, and the RPC's tag. */
	readonly key: string;
	readonly tag: Context.Key<any, (args: unknown) => unknown>;
	readonly args: Schema.Top;
	readonly success: Schema.Top;
	readonly error: Schema.Top;
	/** A `Query.StreamService` or a `stream: true` Command: its body is a Stream. */
	readonly stream: boolean;
	/** A Command without `success`: what its body returns isn't sent. */
	readonly silent: boolean;
	readonly toLayer: (build: unknown) => Layer.Layer<any, any, any>;
}

const isServiceClass = (value: unknown): value is ApiService & Record<PropertyKey, unknown> =>
	typeof value === "function" &&
	typeof (value as { key?: unknown }).key === "string" &&
	typeof (value as { toLayer?: unknown }).toLayer === "function";

const asService = (value: unknown): ApiService | undefined => {
	if (!isServiceClass(value)) return undefined;
	const query = Query.TypeId in value && !(Query.InfiniteTypeId in value);
	if (!query && !Command.isDefinition(value)) return undefined;
	// A `Query.StreamService`: its definition runs a stream, not one fetch.
	const live = query && (value[Query.TypeId] as { live?: unknown }).live !== undefined;
	const success = value.success as Schema.Top;
	const silent = !query && success === (Component.Noop as unknown);
	return {
		key: value.key,
		tag: value as unknown as ApiService["tag"],
		args: value.args,
		success: silent ? Schema.Void : success,
		error: value.error,
		stream: live || (!query && (value as { stream?: unknown }).stream === true),
		silent,
		toLayer: (build) => value.toLayer(build),
	};
};

/** The Query and Command services the shared modules export, each once. */
export const apiServices = (modules: readonly ApiModule[]): readonly ApiService[] => {
	const byKey = new Map<string, ApiService>();
	for (const module of modules)
		for (const value of Object.values(module)) {
			const service = asService(value);
			if (!service) continue;
			const known = byKey.get(service.key);
			if (known && known.tag !== service.tag)
				throw new Error(`Two services are named ${JSON.stringify(service.key)}`);
			byKey.set(service.key, service);
		}
	return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
};

/** One RPC per service, named by its key. */
export const apiGroup = (services: readonly ApiService[]): RpcGroup.RpcGroup<Rpc.Any> =>
	RpcGroup.make(
		...services.map((service) =>
			Rpc.make(service.key, {
				payload: service.args,
				success: service.success,
				error: service.error,
				stream: service.stream,
			}),
		),
	) as unknown as RpcGroup.RpcGroup<Rpc.Any>;

const isClientError = (error: unknown) => Predicate.isTagged(error, "RpcClientError");

type FlatClient = (tag: string, payload: unknown) => any;

/** A service's browser implementation: the RPC, with a broken connection as a defect. */
const remote = (client: FlatClient, service: ApiService) => (args: unknown) =>
	service.stream
		? Stream.catchIf(
				client(service.key, args) as Stream.Stream<unknown, unknown>,
				isClientError,
				(e) => Stream.die(e),
			)
		: Effect.catchIf(
				client(service.key, args) as Effect.Effect<unknown, unknown>,
				isClientError,
				(e) => Effect.die(e),
			);

/** The browser's Layer for the shared modules' services: each calls the server at {@link RPC_PATH}. */
export const apiClient = (modules: readonly ApiModule[]): Layer.Layer<any> => {
	const services = apiServices(modules);
	if (services.length === 0) return Layer.empty as Layer.Layer<any>;
	return Layer.unwrap(
		Effect.map(RpcClient.make(apiGroup(services), { flatten: true }), (client) =>
			Layer.mergeAll(
				...(services.map((service) =>
					service.toLayer(remote(client as unknown as FlatClient, service)),
				) as [Layer.Layer<any>]),
			),
		),
	).pipe(
		Layer.provide(RpcClient.layerProtocolHttp({ url: RPC_PATH })),
		Layer.provide([RpcSerialization.layerNdjson, FetchHttpClient.layer]),
	) as Layer.Layer<any>;
};

/** The services `context` doesn't hold: declared, but no `*.server.ts` implements them. */
export const unimplemented = (
	services: readonly ApiService[],
	context: Context.Context<never>,
): readonly ApiService[] =>
	services.filter((service) => Context.getOption(context, service.tag)._tag === "None");

/** The RPC handlers: each runs the implementation `context` holds. */
export const apiHandlers = (
	services: readonly ApiService[],
	context: Context.Context<never>,
): Record<string, (payload: unknown) => unknown> =>
	Object.fromEntries(
		services.map((service) => {
			const run = Context.get(context as Context.Context<any>, service.tag) as (
				args: unknown,
			) => any;
			const handler = (payload: unknown) => {
				const out = run(payload);
				if (!service.silent) return out;
				return service.stream
					? Stream.map(out as Stream.Stream<unknown>, () => undefined)
					: Effect.asVoid(out as Effect.Effect<unknown>);
			};
			return [service.key, handler];
		}),
	);
