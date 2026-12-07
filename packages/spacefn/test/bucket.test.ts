import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";

import { App, type RequirementsOf } from "../src/apps.ts";
import { bucketLayer } from "../src/node/blob.ts";
import { Bucket } from "../src/services/bucket.ts";
import { Queue } from "../src/services/queue.ts";
import { dir } from "./node/helpers.ts";

const Uploads = Bucket.make("uploads");
const Avatars = Bucket.make("avatars");

const upload = Effect.gen(function* () {
	yield* Uploads.put("a.txt", "hello", { contentType: "text/plain" });
	return Option.getOrThrow(yield* Uploads.get("a.txt"));
});

declare module "../src/apps.ts" {
	interface AppRequirements {
		"types-bucket": RequirementsOf<{ default: typeof upload }>;
		"types-bucket-files": {
			"app/routes/upload.ts": RequirementsOf<{ default: typeof upload }>;
			"app/entry.ts": never;
		};
	}
}

describe("Bucket", () => {
	it("is a Resource with its binding", () => {
		expect(Uploads["~spacefn/infra"]).toMatchObject({
			kind: "bucket",
			name: "uploads",
			key: "bucket:uploads",
			binding: "BUCKET_UPLOADS",
		});
		expect(() => Bucket.make("../up")).toThrow(/lowercase/);
	});

	it("fails App.make when a used bucket isn't in uses", () => {
		const ok = App.make("types-bucket", { uses: [Uploads] });
		// @ts-expect-error the App puts to bucket "uploads"
		const missing = App.make("types-bucket", { uses: [Avatars] });
		expect([ok, missing]).toHaveLength(2);
	});

	it("names the files that need a Resource uses is missing", () => {
		const ok = App.make("types-bucket-files", { uses: [Uploads] });
		// The property the type error asks for: each missing Resource, with its files.
		const named = App.make("types-bucket-files", {
			uses: [Avatars],
			"uses is missing": { "bucket:uploads": "app/routes/upload.ts" },
		});
		const wrong = App.make("types-bucket-files", {
			uses: [Avatars],
			// @ts-expect-error the entry doesn't need the bucket
			"uses is missing": { "bucket:uploads": "app/entry.ts" },
		});
		expect([ok, named, wrong]).toHaveLength(3);
	});

	it.effect("keeps each bucket's objects apart in memory", () =>
		Effect.gen(function* () {
			const object = yield* upload;
			expect(new TextDecoder().decode(object.body)).toBe("hello");
			expect(object.contentType).toBe("text/plain");
			expect(yield* Avatars.list()).toEqual([]);
			yield* Uploads.delete("a.txt");
			expect(yield* Uploads.get("a.txt")).toEqual(Option.none());
		}).pipe(
			Effect.provide(
				Layer.mergeAll(Uploads.layer, Avatars.layer).pipe(Layer.provide(Bucket.memory)),
			),
		),
	);

	it.live("keeps a directory per bucket on Node", () =>
		Effect.gen(function* () {
			yield* upload;
			yield* Avatars.put("ada.png", new Uint8Array([1]));
			expect(yield* Uploads.list()).toEqual(["a.txt"]);
			expect(yield* Avatars.list()).toEqual(["ada.png"]);
		}).pipe(
			Effect.provide(
				Layer.mergeAll(Uploads.layer, Avatars.layer).pipe(
					Layer.provide(bucketLayer(join(dir, "buckets"))),
				),
			),
		),
	);
});

describe("Queue.make", () => {
	it("takes lowercase names only, so two can't share a binding", () => {
		expect(() => Queue.make("Emails")).toThrow(/lowercase/);
		expect(() => Queue.make("emails_2")).toThrow(/lowercase/);
	});
});
