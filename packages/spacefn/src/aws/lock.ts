import * as DynamoDB from "@distilled.cloud/aws/dynamodb";
import { Clock, Config, Effect, Layer, Predicate } from "effect";
import { Lock, LockError } from "spacefn";

import { type Clients, KV_TABLE_VAR, LOCK } from "./storage.ts";

const conditionFailed = (error: unknown) =>
	Predicate.isTagged(error, "ConditionalCheckFailedException");

/** A Lock's item: its key is already `lock:<name>[:<key>]`, which Kv keys can't reach. */
const itemKey = (key: string) => ({ k: { S: key.startsWith(LOCK) ? key : LOCK + key } });

/**
 * Locks on the Kv table: a conditional put takes the item only when it is
 * missing or its `until` (epoch ms) has passed, so every Lambda instance
 * agrees on the holder. `exp` lets the table's TTL delete it later.
 */
export const lockLayer = Layer.effect(
	Lock,
	Effect.gen(function* () {
		const table = yield* Config.String(KV_TABLE_VAR);
		const context = yield* Effect.context<Clients>();
		return {
			acquire: (key, token, ttlMillis) =>
				Effect.gen(function* () {
					const now = yield* Clock.currentTimeMillis;
					const until = now + ttlMillis;
					return yield* DynamoDB.putItem({
						TableName: table,
						Item: {
							...itemKey(key),
							t: { S: token },
							until: { N: String(until) },
							exp: { N: String(Math.ceil(until / 1000)) },
						},
						ConditionExpression: "attribute_not_exists(k) OR #until <= :now",
						ExpressionAttributeNames: { "#until": "until" },
						ExpressionAttributeValues: { ":now": { N: String(now) } },
					}).pipe(
						Effect.as(true),
						Effect.catchIf(conditionFailed, () => Effect.succeed(false)),
					);
				}).pipe(
					Effect.mapError((cause) => new LockError({ key, cause })),
					Effect.provide(context),
				),
			release: (key, token) =>
				DynamoDB.deleteItem({
					TableName: table,
					Key: itemKey(key),
					ConditionExpression: "t = :token",
					ExpressionAttributeValues: { ":token": { S: token } },
				}).pipe(
					Effect.asVoid,
					Effect.catchIf(conditionFailed, () => Effect.void),
					Effect.mapError((cause) => new LockError({ key, cause })),
					Effect.provide(context),
				),
		};
	}),
);
