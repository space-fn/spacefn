// The ClickHouse store against a real server in Docker; skipped when Docker isn't running.
import { execFileSync } from "node:child_process";

import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { CLICKHOUSE_IMAGE } from "../../src/infra/bun.ts";
import { clickhouseSchema, clickhouseStore, ttlDaysOf } from "../../src/observe/clickhouse.ts";
import type { SpanRow } from "../../src/observe/otlp.ts";
import { storeContract } from "./store-contract.ts";

const docker = (...args: string[]) =>
	execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

const hasDocker = (() => {
	try {
		docker("info", "--format", "{{.ServerVersion}}");
		return true;
	} catch {
		return false;
	}
})();

const span = (overrides: Partial<SpanRow>): SpanRow => ({
	traceId: "t1",
	spanId: "s1",
	parentId: null,
	app: "shops",
	platform: "bun",
	name: "Page /",
	kind: 2,
	start: Date.now(),
	duration: 10,
	error: false,
	errorType: null,
	errorMessage: null,
	stack: null,
	attributes: { "user.id": "7" },
	...overrides,
});

describe("clickhouseStore without a server", () => {
	it("reads a table's TTL as ClickHouse writes it back, or as it was sent", () => {
		expect(ttlDaysOf("… TTL toDateTime(intDiv(toInt64(start), 1000)) + toIntervalDay(30) …")).toBe(
			30,
		);
		expect(ttlDaysOf("TTL toDateTime(x) + INTERVAL 7 DAY")).toBe(7);
		expect(ttlDaysOf("ENGINE = MergeTree ORDER BY (app, start)")).toBeUndefined();
	});

	it.effect("fails with OBSERVE_CLICKHOUSE, not a defect, when it cannot start", () =>
		Effect.gen(function* () {
			const store = clickhouseStore("http://127.0.0.1:1/default");
			const error = yield* Effect.flip(store.spans({ since: 0 }));
			expect(error).toMatchObject({ code: "OBSERVE_CLICKHOUSE" });
		}),
	);
});

describe.skipIf(!hasDocker)("clickhouseStore", () => {
	let container = "";
	let url = "";

	beforeAll(async () => {
		container = docker(
			"run",
			"-d",
			"--rm",
			"-e",
			"CLICKHOUSE_SKIP_USER_SETUP=1",
			"-p",
			"127.0.0.1::8123",
			CLICKHOUSE_IMAGE,
		);
		// The container's own address where it's routable (Linux, OrbStack), else the published port.
		const ip = docker(
			"inspect",
			"-f",
			"{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
			container,
		);
		const port = docker("port", container, "8123/tcp").split(":").pop();
		const hosts = [...(ip ? [`http://${ip}:8123`] : []), `http://127.0.0.1:${port}`];
		// Ready once queries answer three times running: /ping can answer before the image restarts it.
		const answers = (host: string) =>
			fetch(`${host}/?query=SELECT%201`, { signal: AbortSignal.timeout(2000) }).then(
				(r) => r.ok,
				() => false,
			);
		let streak = 0;
		for (let i = 0; i < 240; i++) {
			let host: string | undefined;
			for (const candidate of hosts) if (!host && (await answers(candidate))) host = candidate;
			streak = host ? streak + 1 : 0;
			if (host && streak === 3) {
				url = `${host}/default`;
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
		throw new Error("ClickHouse did not start");
	}, 180_000);

	afterAll(() => {
		if (container) docker("rm", "-f", container);
	});

	storeContract((body) => body(clickhouseStore(url)), { expires: false, timeout: 60_000 });

	it.live(
		"writes all of a batch when one table's insert fails once, as tables can't share a transaction",
		() =>
			Effect.gen(function* () {
				let failed = false;
				const flaky = (
					input: Parameters<typeof fetch>[0],
					init?: Parameters<typeof fetch>[1],
				): Promise<Response> => {
					if (!failed && (input as string).includes("INSERT+INTO+logs")) {
						failed = true;
						return Promise.resolve(new Response("Too many parts", { status: 500 }));
					}
					return fetch(input, init);
				};
				const store = clickhouseStore(url, 30, { fetch: flaky });
				const app = `flaky-${crypto.randomUUID()}`;
				const batch = {
					key: app,
					spans: [span({ app, spanId: "a" })],
					logs: [
						{
							time: Date.now(),
							app,
							platform: "bun",
							level: "INFO",
							message: "hello",
							traceId: null,
							spanId: null,
							attributes: {},
						},
					],
					metrics: [],
				};
				yield* store.write(batch);
				expect(failed).toBe(true);
				expect(yield* store.spans({ since: 0, app })).toHaveLength(1);
				expect(yield* store.logs({ since: 0, app })).toHaveLength(1);
			}),
		60_000,
	);

	it.effect(
		"writes spans, logs and metrics and reads them back by window",
		() =>
			Effect.gen(function* () {
				const store = clickhouseStore(url);
				const now = Date.now();
				yield* store.write({
					spans: [
						span({ spanId: "a", start: now - 1000 }),
						span({ spanId: "b", parentId: "a", name: "SQL sqlite", kind: 3, start: now - 900 }),
						span({ traceId: "old", spanId: "c", start: now - 10 * 3_600_000 }),
					],
					logs: [
						{
							time: now,
							app: "shops",
							platform: "bun",
							level: "INFO",
							message: "it's a shop",
							traceId: "t1",
							spanId: "a",
							attributes: {},
						},
					],
					metrics: [
						{
							time: now,
							app: "shops",
							platform: "bun",
							name: "Query FindShop",
							kind: "histogram",
							value: 30,
							count: 3,
							attributes: {},
						},
					],
				});
				const roots = yield* store.spans({ since: now - 3_600_000, app: "shops", rootOnly: true });
				expect(roots.map((s) => s.spanId)).toEqual(["a"]);
				expect(roots[0]?.attributes).toEqual({ "user.id": "7" });
				const sql = yield* store.spans({ since: 0, app: "shops", search: "sql" });
				expect(sql.map((s) => s.name)).toEqual(["SQL sqlite"]);
				const logs = yield* store.logs({ since: 0, app: "shops", traceId: "t1" });
				expect(logs[0]?.message).toBe("it's a shop");
				const metrics = yield* store.metrics({ since: 0, app: "shops", name: "Query FindShop" });
				expect(metrics[0]).toMatchObject({ value: 30, count: 3, kind: "histogram" });
			}),
		60_000,
	);

	it.effect(
		"moves tables that exist to the retention it is started with",
		() =>
			Effect.gen(function* () {
				const ttls = () =>
					Effect.promise(async () => {
						const sql =
							"SELECT name, create_table_query FROM system.tables WHERE database = 'default' ORDER BY name FORMAT JSONEachRow";
						const text = await (
							await fetch(`${new URL(url).origin}/?query=${encodeURIComponent(sql)}`)
						).text();
						return text
							.split("\n")
							.filter(Boolean)
							.map((line) => ttlDaysOf(JSON.parse(line).create_table_query));
					});
				yield* clickhouseStore(url).spans({ since: 0 });
				expect(yield* ttls()).toEqual([30, 30, 30]);
				yield* clickhouseStore(url, 7).spans({ since: 0 });
				expect(yield* ttls()).toEqual([7, 7, 7]);
			}),
		60_000,
	);

	it.effect(
		"stores a batch sent again once in tables made before it did",
		() =>
			Effect.gen(function* () {
				const run = (sql: string, database = "default") =>
					Effect.promise(async () => {
						const params = new URLSearchParams({ database, query: sql });
						const response = await fetch(`${new URL(url).origin}/?${params}`, { method: "POST" });
						if (!response.ok) throw new Error(await response.text());
					});
				yield* run("DROP DATABASE IF EXISTS before_dedupe");
				yield* run("CREATE DATABASE before_dedupe");
				for (const sql of clickhouseSchema(30))
					yield* run(sql.replace(/\nSETTINGS .*$/, ""), "before_dedupe");
				const store = clickhouseStore(`${new URL(url).origin}/before_dedupe`);
				const batch = { spans: [span({ start: Date.now() })], logs: [], metrics: [] };
				yield* store.write(batch);
				yield* store.write(batch);
				expect(yield* store.spans({ since: 0 })).toHaveLength(1);
			}),
		60_000,
	);
});
