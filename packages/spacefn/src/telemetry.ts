import { Config, ConfigProvider, Context, Effect, Layer, Metric, Option, Tracer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { Otlp, type OtlpExporter, OtlpSerialization } from "effect/observability";

import type { SpaceManifest } from "./manifest.ts";
import { BOUNDS } from "./observe/ingest.ts";
import { INFRA } from "./resource.ts";

const EXPORTER_DEFAULTS = {
	OTEL_TRACES_EXPORTER: "otlp",
	OTEL_LOGS_EXPORTER: "otlp",
	OTEL_METRICS_EXPORTER: "otlp",
};

const optional = (name: string) =>
	Effect.map(Config.String(name).pipe(Config.option), Option.getOrUndefined);

/**
 * `OTEL_EXPORTER_OTLP_HEADERS`: `key=value,key=value`, values URL-encoded. A
 * value with a bad percent escape is taken as written and its header named in
 * `undecoded`: a typo there must not keep the App from starting.
 */
export const parseHeaders = (
	text: string | undefined,
): { readonly headers: Record<string, string>; readonly undecoded: ReadonlyArray<string> } => {
	const headers: Record<string, string> = {};
	const undecoded: string[] = [];
	for (const pair of (text ?? "").split(",")) {
		const [key, ...rest] = pair.split("=");
		if (!key?.trim() || rest.length === 0) continue;
		const value = rest.join("=").trim();
		try {
			headers[key.trim()] = decodeURIComponent(value);
		} catch {
			headers[key.trim()] = value;
			undecoded.push(key.trim());
		}
	}
	return { headers, undecoded };
};

/**
 * The client Observe's exporters send with, also sending each batch to
 * `mirror` when set: once, whatever Observe answers, and with the mirror's
 * own headers only, so Observe's token goes to Observe alone.
 */
const mirrored = (mirror: { readonly base: string; readonly headers: Record<string, string> }) =>
	Layer.effect(
		HttpClient.HttpClient,
		Effect.map(HttpClient.HttpClient, (client: HttpClient.HttpClient) => {
			// The exporter sends a batch again with the same body when Observe fails.
			const sent = new WeakSet<object>();
			return HttpClient.transform(client, (effect, request) =>
				Effect.onExit(effect, () => {
					if (sent.has(request.body)) return Effect.void;
					sent.add(request.body);
					const path = new URL(request.url).pathname;
					const copy = HttpClientRequest.post(`${mirror.base.replace(/\/$/, "")}${path}`, {
						headers: mirror.headers,
						body: request.body,
					});
					return Effect.ignore(client.execute(copy));
				}),
			);
		}),
	);

/** Spans named after a framework concept, which each get a metric of their own. */
const CONCEPT = /^(Page|Endpoint|Query|Command|Job|Event|Schedule|SQL) /;

const histograms = new Map<string, Metric.Histogram<number>>();

/** The histogram of `name`'s durations, in milliseconds: `Query FindShop`, `Job SendReceipt`. */
const histogramOf = (name: string) => {
	let metric = histograms.get(name);
	if (!metric)
		histograms.set(
			name,
			(metric = Metric.histogram(name, { description: "Duration (ms)", boundaries: BOUNDS })),
		);
	return metric;
};

/**
 * A Tracer that also records each concept span's duration in a histogram
 * named after it, so the metrics carry the same names as the traces.
 */
const conceptMetrics = (tracer: Tracer.Tracer): Tracer.Tracer =>
	Object.assign(Object.create(tracer) as Tracer.Tracer, {
		span(options: Parameters<Tracer.Tracer["span"]>[0]) {
			const span = tracer.span(options);
			if (!CONCEPT.test(options.name)) return span;
			const end = span.end.bind(span);
			span.end = (endTime, exit) => {
				end(endTime, exit);
				histogramOf(span.name).updateUnsafe(
					Number(endTime - options.startTime) / 1e6,
					Context.empty(),
				);
			};
			return span;
		},
	});

/** `layer` with its Tracer recording {@link conceptMetrics}. */
const withConceptMetrics = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
	Layer.effectContext(
		Effect.map(Layer.build(layer), (context) =>
			Context.add(context, Tracer.Tracer, conceptMetrics(Context.get(context, Tracer.Tracer))),
		),
	);

/**
 * This process's (or Worker isolate's) instance of the App, made when first asked
 * for: a Worker can't make random values at the top of a module.
 */
let instance: string | undefined;
const instanceId = () => (instance ??= crypto.randomUUID());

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
 * traced already, each with a duration histogram of the same name; add your
 * own spans with `Effect.withSpan` and metrics with `Metric`.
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
				attributes: {
					app: manifest.name,
					platform: manifest.platform ?? "bun",
					// Each instance sends its own cumulative metrics: Observe keeps them apart.
					"service.instance.id": instanceId(),
				},
			};
			const observe = manifest.resources
				.map((r) => r[INFRA] as { kind: string; token?: { name: string } })
				.find((info) => info.kind === "observe");
			const observeUrl = observe ? yield* optional("SPACE_OBSERVE_URL") : undefined;
			if (!observeUrl) return Otlp.layerFromConfig({ resource });
			const token = yield* optional(observe?.token?.name ?? "OBSERVE_TOKEN");
			const endpoint = yield* optional("OTEL_EXPORTER_OTLP_ENDPOINT");
			const vendor = parseHeaders(
				endpoint ? yield* optional("OTEL_EXPORTER_OTLP_HEADERS") : undefined,
			);
			if (vendor.undecoded.length > 0)
				yield* Effect.logWarning(
					`OTEL_EXPORTER_OTLP_HEADERS: ${vendor.undecoded.join(", ")} has a percent escape that does not decode, so it is sent as written.`,
				);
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
				? Layer.provide(layer, mirrored({ base: endpoint, headers: vendor.headers }))
				: layer;
		}).pipe(Effect.orDie, Effect.map(withConceptMetrics)),
	).pipe(
		Layer.provide(OtlpSerialization.layerJson),
		// A fallback, so an explicit `OTEL_TRACES_EXPORTER=none` still wins.
		Layer.provide(ConfigProvider.layerAdd(ConfigProvider.fromUnknown(EXPORTER_DEFAULTS))),
	);
