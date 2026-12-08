import { Clock, Effect, Layer } from "effect";
import { Lock, LockError } from "spacefn";

import { SpaceState, atMostEvery } from "./state.ts";

/**
 * Locks as rows of `space_lock` on the state database, which the schedule's
 * own locks share under `schedule:` keys. One upsert takes a row only when it
 * is free or expired, so every process and replica agrees on the holder.
 */
export const lockLayer: Layer.Layer<Lock, never, SpaceState> = Layer.effect(
	Lock,
	Effect.gen(function* () {
		const sql = yield* SpaceState;
		const sweep = atMostEvery(60_000);
		return {
			acquire: (key, token, ttlMillis) =>
				Effect.gen(function* () {
					const now = yield* Clock.currentTimeMillis;
					const rows = yield* sql<{ key: string }>`
						INSERT INTO space_lock (key, owner, expires_at) VALUES (${key}, ${token}, ${now + ttlMillis})
						ON CONFLICT (key) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
						WHERE space_lock.expires_at <= ${now}
						RETURNING key`;
					yield* sweep(
						now,
						sql`DELETE FROM space_lock WHERE key LIKE 'lock:%' AND expires_at <= ${now}`.pipe(
							Effect.asVoid,
						),
					);
					return rows.length > 0;
				}).pipe(Effect.mapError((cause) => new LockError({ key, cause }))),
			release: (key, token) =>
				sql`DELETE FROM space_lock WHERE key = ${key} AND owner = ${token}`.pipe(
					Effect.asVoid,
					Effect.mapError((cause) => new LockError({ key, cause })),
				),
		};
	}),
);
