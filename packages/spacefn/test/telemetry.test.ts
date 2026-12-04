import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { OtlpExporter } from "effect/observability";

import { Env } from "../src/env.ts";
import type { SpaceManifest } from "../src/manifest.ts";
import { Observe } from "../src/observe/resource.ts";
import { telemetry } from "../src/telemetry.ts";

const Dashboard = Observe.make({ token: Env.secret("OBSERVE_TOKEN") });
const manifestOf = (resources: readonly unknown[] = []) =>
	({ name: "todo-app", platform: "node", resources }) as unknown as SpaceManifest;

const collector = () => {
	const sent: { url: string; body: string }[] = [];
	const layer = Layer.succeed(
		HttpClient.HttpClient,
		HttpClient.make((request, url) =>
			Effect.sync(() => {
				const body =
					request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
				sent.push({ url: url.toString(), body });
				return HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 }));
			}),
		),
	);
	return { sent, layer };
};

const run = (env: Record<string, string>, manifest = manifestOf()) => {
	const { sent, layer } = collector();
	const program = Effect.gen(function* () {
		yield* Effect.void.pipe(Effect.withSpan("todos.add"));
		yield* Effect.void.pipe(Effect.withSpan("Query FindTodo"));
		yield* (yield* OtlpExporter.Flusher).flush;
	}).pipe(
		Effect.provide(
			telemetry(manifest).pipe(
				Layer.provide(layer),
				Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
			),
		),
	);
	return Effect.as(program, sent);
};

describe("telemetry", () => {
	it.effect("exports spans as OTLP JSON under the app's name", () =>
		Effect.gen(function* () {
			const sent = yield* run({ OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.test" });
			const traces = sent.find((request) => request.url === "https://otel.test/v1/traces");
			expect(traces?.body).toContain('"todos.add"');
			expect(traces?.body).toContain('"stringValue":"todo-app"');
		}),
	);

	it.effect("takes OTEL_SERVICE_NAME over the app's name", () =>
		Effect.gen(function* () {
			const sent = yield* run({
				OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.test",
				OTEL_SERVICE_NAME: "todos-prod",
			});
			expect(sent.find((r) => r.url.endsWith("/v1/traces"))?.body).toContain(
				'"stringValue":"todos-prod"',
			);
		}),
	);

	it.effect("defaults exporters to otlp, but an explicit none wins", () =>
		Effect.gen(function* () {
			const sent = yield* run({
				OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.test",
				OTEL_TRACES_EXPORTER: "none",
			});
			expect(sent.some((r) => r.url.endsWith("/v1/traces"))).toBe(false);
		}),
	);

	it.effect("reports to Observe with its token when the App uses it, mirroring OTEL_*", () =>
		Effect.gen(function* () {
			const sent = yield* run(
				{
					SPACE_OBSERVE_URL: "http://observe.test",
					OBSERVE_TOKEN: "secret",
					OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.test",
				},
				manifestOf([Dashboard]),
			);
			const urls = sent.map((r) => r.url);
			expect(urls).toContain("http://observe.test/v1/traces");
			expect(urls).toContain("https://otel.test/v1/traces");
			const body = sent.find((r) => r.url === "http://observe.test/v1/traces")?.body ?? "";
			expect(body).toContain('"key":"app"');
			expect(body).toContain('"key":"platform"');
		}),
	);

	it.effect("records a duration histogram named after each concept span", () =>
		Effect.gen(function* () {
			const sent = yield* run({ OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.test" });
			const metrics = sent.find((r) => r.url.endsWith("/v1/metrics"))?.body ?? "";
			expect(metrics).toContain('"name":"Query FindTodo"');
			expect(metrics).not.toContain('"name":"todos.add"');
		}),
	);

	it.effect("ignores SPACE_OBSERVE_URL when the App does not use Observe", () =>
		Effect.gen(function* () {
			expect(yield* run({ SPACE_OBSERVE_URL: "http://observe.test" })).toEqual([]);
		}),
	);

	it.effect("is off without an endpoint", () =>
		Effect.gen(function* () {
			expect(yield* run({})).toEqual([]);
		}),
	);
});
