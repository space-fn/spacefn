import { Context, Effect, Layer, Predicate, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { isHttpError, SpaceError, statusOf } from "../errors.ts";
import type { ManifestRoute, Unchecked } from "../manifest.ts";
import type { Access, UserFor } from "../ui/access.ts";
import type { RawParams } from "../ui/page.ts";
import type { Bindings, BoundParams } from "../ui/params.ts";
import { runCheck, checkSignedIn } from "./access.ts";
import { bindRoute } from "./bind.ts";
import { Input, rawParams } from "./input.ts";
import { noMiddleware, type AroundRoute } from "./middleware.ts";
import type { UploadLimits } from "./multipart.ts";
import { handleErrors, toResponse } from "./respond.ts";

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
export type Method = (typeof METHODS)[number];

const EndpointTypeId = "~spacefn/Endpoint";

type Codec = Schema.Codec<any, any, any>;

/** What the handler may return: anything, or what `success` declares. */
type Success<S> = [S] extends [never] ? unknown : S extends Schema.Top ? S["Type"] : unknown;

/** A decoded part of the request: `undefined` when the Endpoint declares no schema for it. */
type Decoded<S> = [S] extends [never] ? undefined : S extends Schema.Top ? S["Type"] : undefined;

export interface EndpointOptions<
	P extends Bindings,
	Q extends Codec,
	B extends Codec,
	A extends Access<RawParams, BoundParams<P>> = Access<RawParams, BoundParams<P>>,
	S extends Codec = Codec,
> {
	/** The path's params, as a Page's: a Query loads the record, a Schema decodes the segment; either failing is a 404. */
	readonly params?: P;
	/** The search params; a bad one is a 400. */
	readonly query?: Q;
	/** The body: JSON, a form or multipart. A bad one is a 400. */
	readonly body?: B;
	readonly limits?: UploadLimits;
	/**
	 * Who may call it. No user where one is required is a 401, checked before
	 * anything is read; then the params are loaded, and a Check's `false`,
	 * with them as `params`, is a 403, before the search params and body are read.
	 */
	readonly access: A;
	/** The handler's value, encoded with this Schema and sent as JSON. Without it, see `toResponse`. */
	readonly success?: S;
	/**
	 * The error classes the handler may fail with, each answered with its class's
	 * `httpApiStatus` and its fields as JSON. spacefn's HTTP errors need no
	 * declaring; any other failure is a 500.
	 */
	readonly errors?: readonly Codec[];
}

/** What an Endpoint's handler gets. */
export interface EndpointInput<P extends Bindings, Q, B, A = unknown> {
	readonly params: BoundParams<P>;
	readonly query: Decoded<Q>;
	readonly body: Decoded<B>;
	/** The signed-in user; set whenever `access` required one. */
	readonly user: UserFor<A>;
}

/** One method of a route file. Its handler's value becomes the response (see `toResponse`). */
export interface Endpoint<out R = any> {
	/** What the handler needs, for `App.make`'s check of `uses`; only in the types. */
	readonly "~requirements"?: R;
	readonly [EndpointTypeId]: typeof EndpointTypeId;
	readonly method: Method;
	readonly options: EndpointOptions<Bindings, Codec, Codec>;
	readonly handler: (
		input: EndpointInput<Bindings, unknown, unknown>,
	) => Effect.Effect<unknown, unknown, any>;
}

const verb =
	(method: Method) =>
	<
		const P extends Bindings = {},
		Q extends Codec = never,
		B extends Codec = never,
		const Ac extends Access<RawParams, BoundParams<P>> = Access<RawParams, BoundParams<P>>,
		S extends Codec = never,
	>(
		options: EndpointOptions<P, Q, B, Ac, S>,
	) => ({
		/** The handler: any Effect, its value the response. */
		handle: <A extends Success<S>, E, R>(
			handler: (input: EndpointInput<P, Q, B, Ac>) => Effect.Effect<A, E, R>,
		): Endpoint<R> => ({
			[EndpointTypeId]: EndpointTypeId,
			method,
			options: options as unknown as Endpoint["options"],
			handler: handler as unknown as Endpoint["handler"],
		}),
	});

/**
 * A route file for webhooks and public APIs: its default export is one
 * Endpoint, or an array of them for several methods.
 *
 * ```ts
 * export default Endpoint.post({ body: StripeEvent, access: Stripe.signed }).handle(
 *   ({ body }) => Billing.apply(body),
 * );
 * ```
 */
export const Endpoint = {
	get: verb("GET"),
	post: verb("POST"),
	put: verb("PUT"),
	patch: verb("PATCH"),
	delete: verb("DELETE"),
	options: verb("OPTIONS"),
} as const;

export const isEndpoint = (value: unknown): value is Endpoint =>
	Predicate.hasProperty(value, EndpointTypeId);

/** The convention file being served, so input accessors can name the catch-all parameter. */
export class CurrentRoute extends Context.Service<
	CurrentRoute,
	{ readonly file: string; readonly catchAll: string | undefined }
>()("spacefn/http/CurrentRoute") {}

const routeError = (entry: Unchecked<ManifestRoute>, message: string, hint: string) =>
	new SpaceError({ code: "ROUTE_EXPORT", message, hint, file: entry.file });

const endpointsOf = (
	entry: Unchecked<ManifestRoute>,
): Effect.Effect<readonly Endpoint[], SpaceError> => {
	const value = (entry.module as { default?: unknown }).default;
	const list: readonly unknown[] = Array.isArray(value) ? value : [value];
	if (list.length === 0 || !list.every(isEndpoint))
		return Effect.fail(
			routeError(
				entry,
				"The default export is not an Endpoint or a Page",
				'Export one with: export default Endpoint.get({ access: "anyone" }).handle(...), or a Page from spacefn/ui',
			),
		);
	const seen = new Set<Method>();
	for (const endpoint of list) {
		if (seen.has(endpoint.method))
			return Effect.fail(routeError(entry, `Two ${endpoint.method} Endpoints`, "Keep one."));
		seen.add(endpoint.method);
	}
	return Effect.succeed(list);
};

/** A declared error as JSON, `{ error: "Tag", ...fields }`, with its class's status. */
const declaredError = (schema: Codec, error: unknown) =>
	Effect.map(Effect.orDie(Schema.encodeUnknownEffect(schema)(error)), (encoded) => {
		const { _tag, ...fields } = encoded as { readonly _tag?: string };
		return HttpServerResponse.jsonUnsafe({ error: _tag, ...fields }, { status: statusOf(schema) });
	});

/** The handler's failures: spacefn's HTTP errors pass on, declared ones are answered, the rest die as a 500. */
const answerFailure =
	(errors: readonly Codec[]) =>
	(error: unknown): Effect.Effect<HttpServerResponse.HttpServerResponse, unknown> => {
		if (isHttpError(error)) return Effect.fail(error);
		const declared = errors.find((schema) => Schema.is(schema)(error));
		return declared ? declaredError(declared, error) : Effect.die(error);
	};

const decodeOr = <S extends Codec | undefined>(
	schema: S,
	read: (schema: Codec) => Effect.Effect<unknown, unknown, any>,
) => (schema === undefined ? Effect.succeed(undefined) : read(schema));

/** Runs one Endpoint: the sign-in, the params, the Check, the search params and body, then the handler, as a response. */
const serve = (endpoint: Endpoint) =>
	Effect.gen(function* () {
		const { query, body, limits, params = {}, success, errors = [] } = endpoint.options;
		const access = endpoint.options.access as Access<unknown, unknown>;
		const raw = (yield* rawParams) as RawParams;
		const user = yield* checkSignedIn(access);
		const bound = yield* bindRoute(params, raw);
		yield* runCheck(access, { user, payload: raw, params: bound });
		const decodedQuery = yield* decodeOr(query, (schema) => Input.query(schema));
		const decodedBody = yield* decodeOr(body, (schema) => Input.body(schema, limits));
		return yield* endpoint
			.handler({
				params: bound as never,
				query: decodedQuery as never,
				body: decodedBody as never,
				user,
			})
			.pipe(
				Effect.flatMap((value) =>
					success === undefined ? Effect.succeed(value) : Schema.encodeEffect(success)(value),
				),
				Effect.flatMap(toResponse),
				Effect.catch(answerFailure(errors)),
			);
	});

const methodNotAllowed = (allowed: readonly Method[]) =>
	HttpServerResponse.jsonUnsafe(
		{ error: "MethodNotAllowed", message: `Use ${allowed.join(", ")}` },
		{ status: 405, headers: { allow: allowed.join(", ") } },
	);

/**
 * Registers every Endpoint of the manifest on the router. Each one's failures
 * are answered by `handleErrors`; a method a file does not handle is a 405
 * with an `Allow` header. A file without a valid default export fails the
 * layer, so a broken app stops at startup, not at the first request.
 *
 * Handler requirements are not tracked here: route modules are `unknown` to
 * the core, and the Platform provides the App's services around the router.
 */
export const routesLayer = (
	routes: readonly Unchecked<ManifestRoute>[],
	around: AroundRoute = noMiddleware,
): Layer.Layer<never, SpaceError, HttpRouter.HttpRouter> =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			const router = yield* HttpRouter.HttpRouter;
			for (const entry of routes) {
				const endpoints = yield* endpointsOf(entry);
				const current = CurrentRoute.of({ file: entry.file, catchAll: entry.catchAll });
				for (const endpoint of endpoints)
					yield* router.add(
						endpoint.method,
						entry.path,
						// The folders' middleware wraps the Endpoint; their failures are answered too.
						handleErrors(around(entry.file, handleErrors(serve(endpoint)))).pipe(
							Effect.provideService(CurrentRoute, current),
						) as Effect.Effect<HttpServerResponse.HttpServerResponse>, // see the note above
					);
				const allowed = endpoints.map((endpoint) => endpoint.method);
				const notAllowed = methodNotAllowed(allowed);
				for (const method of METHODS)
					if (!allowed.includes(method))
						// Inside the folders' middleware too: a guard answers before the 405 says the path exists.
						yield* router.add(
							method,
							entry.path,
							handleErrors(around(entry.file, Effect.succeed(notAllowed))).pipe(
								Effect.provideService(CurrentRoute, current),
							) as Effect.Effect<HttpServerResponse.HttpServerResponse>,
						);
			}
		}),
	);
