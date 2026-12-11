/**
 * The Platform's Capabilities, for an App's `entry.ts`: Kv, Blob, Queue, Bus,
 * RateLimitStore, Lock, Mail (logged until a real driver follows it), an `HttpClient`
 * and how databases connect.
 *
 * ```ts
 * import { platform } from "spacefn/platform";
 * export default app(manifest, { services: [platform(manifest), ...] });
 * ```
 *
 * The spacefn Vite plugin replaces this module with the `platform` of
 * `spacefn/internal/cloudflare` or `spacefn/internal/bun`, by the App's
 * Platform in `infra/app.ts`, so the entry is the same file on both. This
 * file only runs when the plugin is missing.
 */
import type { Layer } from "effect";
import type { HttpClient } from "effect/http";

import type { DbConnector } from "./app-layer.ts";
import type { SpaceManifest } from "./manifest.ts";
import type { Blob } from "./services/blob.ts";
import type { Bucket } from "./services/bucket.ts";
import type { Bus } from "./services/bus.ts";
import type { Kv } from "./services/kv.ts";
import type { Lock } from "./services/lock.ts";
import type { Mail } from "./services/mail/index.ts";
import type { Queue } from "./services/queue.ts";
import type { RateLimitStore } from "./services/rate-limit.ts";

/** The Capabilities every Platform provides. */
export type PlatformServices =
	| Kv
	| Blob
	| Bucket
	| Queue
	| Bus
	| RateLimitStore
	| Lock
	| Mail
	| HttpClient.HttpClient
	| DbConnector;

export const platform = (
	_manifest: Pick<SpaceManifest, "resources">,
): Layer.Layer<PlatformServices> => {
	throw new Error(
		'spacefn/platform is provided by the spacefn Vite plugin: add plugins: [space()] from "spacefn/vite" to the Vite config',
	);
};
