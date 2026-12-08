// spacefn's own tests: a manifest's routes served in memory with the services given, without an
// entry or the Vite plugin. Apps test themselves with testApp from spacefn/testing.
import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest } from "effect/http";

import { httpLayer, routerConfig } from "../src/http/app.ts";
import type {
	ManifestApi,
	ManifestErrorPage,
	ManifestLang,
	ManifestMiddleware,
	ManifestRoute,
	ManifestUi,
	Unchecked,
} from "../src/manifest.ts";
import { RPC_PATH } from "../src/ui/api.ts";

const ORIGIN = "http://app.test";

export interface Served extends AsyncDisposable {
	/** Sends a request. A path is resolved against `http://app.test`. */
	readonly fetch: (input: string | Request, init?: RequestInit) => Promise<Response>;
	/** Calls a Query or Command over RPC and gives the raw newline-delimited JSON answer. */
	readonly rpc: (service: { readonly key: string }, payload?: unknown) => Promise<Response>;
	readonly dispose: () => Promise<void>;
}

export const serve = <A, E>(
	manifest: {
		readonly routes?: readonly Unchecked<ManifestRoute>[];
		readonly ui?: Unchecked<ManifestUi> | undefined;
		readonly api?: readonly ManifestApi[];
		readonly middleware?: readonly Unchecked<ManifestMiddleware>[];
		readonly lang?: ManifestLang;
		readonly errorPages?: readonly Unchecked<ManifestErrorPage>[];
		readonly dev?: boolean;
	},
	services?: Layer.Layer<A, E>,
	/** The client's address, as a Platform's server gives it. */
	remoteAddress?: string,
): Served => {
	const app = HttpRouter.toWebHandler(
		httpLayer(
			{
				routes: manifest.routes ?? [],
				ui: manifest.ui,
				api: manifest.api ?? [],
				middleware: manifest.middleware ?? [],
				lang: manifest.lang,
				errorPages: manifest.errorPages,
				dev: manifest.dev,
			},
			services,
		).pipe(Layer.provide(HttpServer.layerServices)),
		{
			disableLogger: true,
			routerConfig,
			middleware: (handle) =>
				Effect.updateService(handle, HttpServerRequest.HttpServerRequest, (request) =>
					request.modify({ remoteAddress: Option.fromUndefinedOr(remoteAddress) }),
				),
		},
	);
	const fetch: Served["fetch"] = (input, init) =>
		app.handler(typeof input === "string" ? new Request(new URL(input, ORIGIN), init) : input);
	return {
		fetch,
		rpc: (service, payload = {}) =>
			fetch(RPC_PATH, {
				method: "POST",
				headers: { origin: ORIGIN, "content-type": "application/ndjson" },
				body: `${JSON.stringify({ _tag: "Request", id: "1", tag: service.key, payload, headers: [] })}\n`,
			}),
		dispose: app.dispose,
		[Symbol.asyncDispose]: app.dispose,
	};
};
