import { Config, ConfigProvider, Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { Otlp, type OtlpExporter, OtlpSerialization } from "effect/observability";

import type { SpaceManifest } from "./manifest.ts";
import { INFRA } from "./resource.ts";

const EXPORTER_DEFAULTS = {
	OTEL_TRACES_EXPORTER: "otlp",
	OTEL_LOGS_EXPORTER: "otlp",
	OTEL_METRICS_EXPORTER: "otlp",
};

const optional = (name: string) =>
	Effect.map(Config.String(name).pipe(Config.option), Option.getOrUndefined);

/** `OTEL_EXPORTER_OTLP_HEADERS`: `key=value,key=value`, values URL-encoded. */
const parseHeaders = (text: string | undefined): Record<string, string> =>
	Object.fromEntries(
		(text ?? "")
			.split(",")
			.map((pair) => pair.split("="))
			.filter(([key, value]) => key?.trim() && value !== undefined)
			.map(([key, ...value]) => [key!.trim(), decodeURIComponent(value.join("=").trim())]),
	);

/** The client Observe's exporters send with, also sending each request to `mirror` when set. */
const mirrored = (mirror: { readonly base: string; readonly headers: Record<string, string> }) =>
	Layer.effect(
		HttpClient.HttpClient,
		Effect.map(HttpClient.HttpClient, (client: HttpClient.HttpClient) =>
			HttpClient.transform(client, (effect, request) =>
				Effect.tap(effect, () => {
					const path = new URL(request.url).pathname;
					const copy = request.pipe(
						HttpClientRequest.setUrl(`${mirror.base.replace(/\/$/, "")}${path}`),
						HttpClientRequest.setHeaders(mirror.headers),
					);
					return Effect.ignore(client.execute(copy));
				}),
			),
		),
	);

/**
 * Traces, logs and metrics over OTLP. When the App's `uses` lists Observe,
 * they go to it (`SPACE_OBSERVE_URL`, set by the Platform), and also to
 * `OTEL_EXPORTER_OTLP_ENDPOINT` when that is set. Otherwise the standard
 * `OTEL_*` variables configure it, and without an endpoint it is off.
 *
 * Every span, log and metric carries the App's name (`app`, and
 * `service.name` unless `OTEL_SERVICE_NAME` says otherwise) and its
 * Platform (`platform`). It sends JSON through `HttpClient`, so it runs on
 * Workers; there the target flushes with `OtlpExporter.Flusher` before the
 * request ends.
 *
 * Requests, Pages, Queries, Commands, Jobs, Events, Schedules and SQL are
 * traced already; add your own spans with `Effect.withSpan`.
 */
export const telemetry = (
	manifest: SpaceManifest,
): Layer.Layer<OtlpExporter.Flusher, never, HttpClient.HttpClient> =>
	Layer.unwrap(
		Effect.gen(function* () {
			const name = Option.getOrElse(
				yield* Config.String("OTEL_SERVICE_NAME").pipe(Config.option),
				() => manifest.name,
			);
			const resource = {
				serviceName: name,
				attributes: { app: manifest.name, platform: manifest.platform ?? "node" },
			};
			const observe = manifest.resources
				.map((r) => r[INFRA] as { kind: string; token?: { name: string } })
				.find((info) => info.kind === "observe");
			const observeUrl = observe ? yield* optional("SPACE_OBSERVE_URL") : undefined;
			if (!observeUrl) return Otlp.layerFromConfig({ resource });
			const token = yield* optional(observe?.token?.name ?? "OBSERVE_TOKEN");
			const endpoint = yield* optional("OTEL_EXPORTER_OTLP_ENDPOINT");
			const layer = Otlp.layer({
				baseUrl: observeUrl,
				resource,
				headers: token ? { authorization: `Bearer ${token}` } : {},
				// In `space dev`, see a request in Observe a second after it ends.
				...(manifest.dev
					? {
							tracerExportInterval: "1 second",
							loggerExportInterval: "1 second",
							metricsExportInterval: "10 seconds",
						}
					: {}),
			});
			return endpoint
				? Layer.provide(
						layer,
						mirrored({
							base: endpoint,
							headers: parseHeaders(yield* optional("OTEL_EXPORTER_OTLP_HEADERS")),
						}),
					)
				: layer;
		}).pipe(Effect.orDie),
	).pipe(
		Layer.provide(OtlpSerialization.layerJson),
		// A fallback, so an explicit `OTEL_TRACES_EXPORTER=none` still wins.
		Layer.provide(ConfigProvider.layerAdd(ConfigProvider.fromUnknown(EXPORTER_DEFAULTS))),
	);
