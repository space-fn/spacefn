import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { OtlpExporter } from "effect/observability";

import { Env } from "../src/env.ts";
import type { SpaceManifest } from "../src/manifest.ts";
import { Observe } from "../src/observe/resource.ts";
import { parseHeaders, telemetry } from "../src/telemetry.ts";

const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
const manifestOf = (resources: readonly unknown[] = []) =>
	({ name: "todo-app", platform: "node", resources }) as unknown as SpaceManifest;

const collector = (observe = 200) => {
	const sent: { url: string; body: string; authorization: string | undefined }[] = [];
	const layer = Layer.succeed(
		HttpClient.HttpClient,
		HttpClient.make((request, url) =>
			Effect.sync(() => {
				const body =
					request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
				sent.push({ url: url.toString(), body, authorization: request.headers.authorization });
				const status = url.hostname === "observe.test" ? observe : 200;
				return HttpClientResponse.fromWeb(request, new Response("{}", { status }));
			}),
		),
	);
	return { sent, layer };
};

const run = (env: Record<string, string>, manifest = manifestOf(), observe = 200) => {
	const { sent, layer } = collector(observe);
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

	const both = {
		SPACE_OBSERVE_URL: "http://observe.test",
		OBSERVE_TOKEN: "secret",
		OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.test",
		OTEL_EXPORTER_OTLP_HEADERS: "x-vendor-key=abc",
	};

	it("takes a header whose percent escape does not decode as written", () => {
		expect(parseHeaders("x-key=a%20b, bad=%E0%A4%A,empty")).toEqual({
			headers: { "x-key": "a b", bad: "%E0%A4%A" },
			undecoded: ["bad"],
		});
	});

	it.effect("keeps Observe's token from the endpoint it mirrors to", () =>
		Effect.gen(function* () {
			const sent = yield* run(both, manifestOf([Dashboard]));
			const to = (host: string) => sent.filter((r) => r.url === `${host}/v1/traces`);
			expect(to("http://observe.test").map((r) => r.authorization)).toEqual(["Bearer secret"]);
			expect(to("https://otel.test").map((r) => r.authorization)).toEqual([undefined]);
		}),
	);

	it.live("mirrors a batch once, though Observe fails and is tried again", () =>
		Effect.gen(function* () {
			const sent = yield* run(both, manifestOf([Dashboard]), 503);
			const to = (host: string) => sent.filter((r) => r.url === `${host}/v1/traces`);
			expect(to("http://observe.test").length).toBeGreaterThan(1);
			expect(to("https://otel.test")).toHaveLength(1);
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
