import { Effect, Option } from "effect";

import { Files } from "#infra/storage.ts";

/** Stores a file in the bucket and reads it back. */
export const roundTrip = Effect.gen(function* () {
	yield* Files.put("notes/a.txt", "stored in r2", { contentType: "text/plain" });
	const file = Option.getOrThrow(yield* Files.get("notes/a.txt"));
	return { text: new TextDecoder().decode(file.body), type: file.contentType };
});
