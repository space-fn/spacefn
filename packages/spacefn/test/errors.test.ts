import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import {
	BadRequest,
	Conflict,
	Forbidden,
	formatSpaceError,
	httpStatus,
	isHttpError,
	NotFound,
	PayloadTooLarge,
	ServiceUnavailable,
	SpaceError,
	TooManyRequests,
	Unauthorized,
	UnsupportedMediaType,
} from "../src/http/errors.ts";

describe("httpStatus", () => {
	it("maps each HTTP error to its status", () => {
		expect(
			[
				new BadRequest({ message: "x" }),
				new Unauthorized({}),
				new Forbidden({}),
				new NotFound({}),
				new Conflict({ message: "x" }),
				new PayloadTooLarge({ limitBytes: 1 }),
				new UnsupportedMediaType({ message: "x" }),
				new TooManyRequests({}),
				new ServiceUnavailable({ message: "GitHub is down" }),
			].map(httpStatus),
		).toEqual([400, 401, 403, 404, 409, 413, 415, 429, 503]);
	});

	it("words the errors that carry no message from their fields", () => {
		expect(new TooManyRequests({ retryAfterSeconds: 30 }).message).toBe(
			"Too many tries. Try again in 30 seconds.",
		);
		expect(new TooManyRequests({}).message).toBe("Too many tries. Wait a little and try again.");
		expect(new PayloadTooLarge({ limitBytes: 1024 }).message).toBe(
			"That is too large. The limit is 1024 bytes.",
		);
	});

	it("treats anything else as a 500", () => {
		expect(
			[new Error("boom"), "nope", null, { _tag: "Other" }, { _tag: "toString" }].map(httpStatus),
		).toEqual([500, 500, 500, 500, 500]);
		expect(isHttpError(new SpaceError({ code: "X", message: "y" }))).toBe(false);
	});
});

describe("tagged errors", () => {
	it.effect("can be caught by tag", () =>
		Effect.gen(function* () {
			const result = yield* Effect.fail(new NotFound({ message: "no todo 7" })).pipe(
				Effect.catchTag("NotFound", (e) => Effect.succeed(`caught: ${e.message}`)),
			);
			expect(result).toBe("caught: no todo 7");
		}),
	);

	it("round-trip through their schema, e.g. across Durable Object RPC", () => {
		const error = new BadRequest({
			message: "invalid",
			issues: [{ path: "title", message: "required" }],
		});
		const encoded = Schema.encodeSync(BadRequest)(error);
		const decoded = Schema.decodeUnknownSync(BadRequest)(JSON.parse(JSON.stringify(encoded)));
		expect(decoded).toBeInstanceOf(BadRequest);
		expect(decoded.issues).toEqual([{ path: "title", message: "required" }]);
	});
});

describe("formatSpaceError", () => {
	it("prints the code, file, message and hint", () => {
		const error = new SpaceError({
			code: "CONFIG",
			message: "bad target",
			file: "configs/vite.ts",
			hint: "Use cloudflare or bun.",
		});
		expect(formatSpaceError(error)).toBe(
			"[CONFIG] configs/vite.ts: bad target\n  hint: Use cloudflare or bun.",
		);
		expect(formatSpaceError(new SpaceError({ code: "X", message: "y" }))).toBe("[X] y");
	});
});
