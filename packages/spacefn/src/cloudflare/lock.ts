import { Effect, Layer } from "effect";
import { Lock, LockError } from "spacefn";

import { binding, type WorkerEnv } from "./bindings.ts";

/** The Durable Object namespace `Lock` uses; the entry exports {@link SpaceLock} for it. */
export const LOCK_BINDING = "SPACE_LOCK";

const HELD = "held";

interface Held {
	readonly token: string;
	readonly expiresAt: number;
}

type LockRequest =
	| { readonly op: "acquire"; readonly token: string; readonly ttlMillis: number }
	| { readonly op: "release"; readonly token: string };

/**
 * The holder of one key. It lives in the object's storage, so it survives the
 * object being evicted, and an alarm deletes it when its time passes.
 */
export class SpaceLock {
	readonly #ctx: DurableObjectState;

	constructor(ctx: DurableObjectState, _env: unknown) {
		this.#ctx = ctx;
	}

	async fetch(request: Request): Promise<Response> {
		const body = (await request.json()) as LockRequest;
		const now = Date.now();
		const storage = this.#ctx.storage;
		// Storage calls don't let other requests in between, so read-then-write is atomic.
		const current = await storage.get<Held>(HELD);
		if (body.op === "release") {
			if (current?.token === body.token) await storage.deleteAll();
			return Response.json({ released: true });
		}
		if (current && current.expiresAt > now) return Response.json({ taken: false });
		const expiresAt = now + body.ttlMillis;
		await storage.put(HELD, { token: body.token, expiresAt } satisfies Held);
		await storage.setAlarm(expiresAt);
		return Response.json({ taken: true });
	}

	async alarm(): Promise<void> {
		const current = await this.#ctx.storage.get<Held>(HELD);
		if (current && current.expiresAt <= Date.now()) await this.#ctx.storage.deleteAll();
	}
}

/** `Lock` on {@link SpaceLock}: one object per key, so every location sees the same holder. */
export const lockLayer = (env: WorkerEnv): Layer.Layer<Lock> => {
	const call = (key: string, body: LockRequest) =>
		Effect.tryPromise({
			try: async () => {
				const namespace = binding<DurableObjectNamespace>(env, LOCK_BINDING, "Durable Object");
				const response = await namespace.get(namespace.idFromName(key)).fetch("https://lock/", {
					method: "POST",
					body: JSON.stringify(body),
				});
				if (!response.ok) throw new Error(`The lock answered ${response.status}`);
				return (await response.json()) as { taken?: boolean };
			},
			catch: (cause) => new LockError({ key, cause }),
		});
	return Layer.succeed(Lock, {
		acquire: (key, token, ttlMillis) =>
			Effect.map(call(key, { op: "acquire", token, ttlMillis }), (answer) => answer.taken === true),
		release: (key, token) => Effect.asVoid(call(key, { op: "release", token })),
	});
};
