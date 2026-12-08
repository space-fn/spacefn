import * as Credentials from "@distilled.cloud/aws/Credentials";
import * as Region from "@distilled.cloud/aws/Region";
import { beforeEach, describe, expect, it, vi } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";
import { Lock } from "spacefn";
import { lockLayer } from "spacefn/aws/runtime";

type Item = Record<string, { S?: string; N?: string }>;

/**
 * DynamoDB's PutItem and DeleteItem on one in-memory table, enough to check
 * the conditions the Lock sends.
 */
const fakeDynamo = () => {
	const table = new Map<string, Item>();
	const failed = () =>
		new Response(
			JSON.stringify({
				__type: "com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException",
				message: "The conditional request failed",
			}),
			{ status: 400, headers: { "content-type": "application/x-amz-json-1.0" } },
		);
	const ok = () =>
		new Response("{}", { status: 200, headers: { "content-type": "application/x-amz-json-1.0" } });
	const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const target = request.headers.get("x-amz-target") ?? "";
		const body = await request.json();
		if (target.endsWith("PutItem")) {
			const key = body.Item.k.S as string;
			const current = table.get(key);
			const now = Number(body.ExpressionAttributeValues[":now"].N);
			if (current && Number(current.until?.N) > now) return failed();
			table.set(key, body.Item);
			return ok();
		}
		if (target.endsWith("DeleteItem")) {
			const key = body.Key.k.S as string;
			if (table.get(key)?.t?.S !== body.ExpressionAttributeValues[":token"].S) return failed();
			table.delete(key);
			return ok();
		}
		return new Response("unexpected " + target, { status: 500 });
	};
	return { table, fetch: fetch as typeof globalThis.fetch };
};

const layerWith = (fetch: typeof globalThis.fetch) =>
	lockLayer.pipe(
		Layer.provide(
			Layer.mergeAll(
				Credentials.fromEnv(),
				Region.fromEnv(),
				FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
			),
		),
		Layer.provide(
			ConfigProvider.layer(
				ConfigProvider.fromUnknown({
					SPACE_KV_TABLE: "kv",
					AWS_REGION: "us-east-1",
				}),
			),
		),
	);

const Sync = Lock.make("sync", { ttl: "1 minute" });

describe("AWS Lock", () => {
	// The credential chain reads the process environment; nothing reaches AWS.
	beforeEach(() => {
		vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
		vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
		return () => vi.unstubAllEnvs();
	});

	it.effect("takes the item with a conditional put and frees it only for its token", () => {
		const dynamo = fakeDynamo();
		return Effect.gen(function* () {
			const first = yield* Sync.acquire();
			const second = yield* Sync.acquire();
			expect(Option.isSome(first)).toBe(true);
			expect(Option.isNone(second)).toBe(true);
			expect([...dynamo.table.keys()]).toEqual(["lock:sync"]);

			yield* Sync.release("someone-else");
			expect(dynamo.table.size).toBe(1);
			yield* Sync.release(Option.getOrThrow(first).token);
			expect(dynamo.table.size).toBe(0);
		}).pipe(Effect.provide(layerWith(dynamo.fetch)));
	});
});
