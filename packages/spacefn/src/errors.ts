import { Schema, SchemaAST } from "effect";

/**
 * Errors a handler can fail with to answer with a specific HTTP status, which
 * each class declares with Effect's `httpApiStatus` annotation. They are schema-backed, so they survive serialization (Durable Object RPC,
 * queues) and can be matched with `Effect.catchTag`.
 */
export class BadRequest extends Schema.TaggedError<BadRequest>()(
	"BadRequest",
	{
		message: Schema.String,
		issues: Schema.optional(
			Schema.Array(Schema.Struct({ path: Schema.String, message: Schema.String })),
		),
	},
	{ httpApiStatus: 400 },
) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
	"Unauthorized",
	{
		message: Schema.optional(Schema.String),
	},
	{ httpApiStatus: 401 },
) {}

export class Forbidden extends Schema.TaggedError<Forbidden>()(
	"Forbidden",
	{
		message: Schema.optional(Schema.String),
	},
	{ httpApiStatus: 403 },
) {}

export class NotFound extends Schema.TaggedError<NotFound>()(
	"NotFound",
	{
		message: Schema.optional(Schema.String),
	},
	{ httpApiStatus: 404 },
) {}

export class Conflict extends Schema.TaggedError<Conflict>()(
	"Conflict",
	{
		message: Schema.String,
	},
	{ httpApiStatus: 409 },
) {}

export class PayloadTooLarge extends Schema.TaggedError<PayloadTooLarge>()(
	"PayloadTooLarge",
	{
		limitBytes: Schema.Number,
	},
	{ httpApiStatus: 413 },
) {
	/** Worded from the limit, so a page can show it as is. */
	override get message() {
		return `That is too large. The limit is ${this.limitBytes} bytes.`;
	}
}

export class UnsupportedMediaType extends Schema.TaggedError<UnsupportedMediaType>()(
	"UnsupportedMediaType",
	{ message: Schema.String },
	{ httpApiStatus: 415 },
) {}

export class TooManyRequests extends Schema.TaggedError<TooManyRequests>()(
	"TooManyRequests",
	{
		retryAfterSeconds: Schema.optional(Schema.Number),
	},
	{ httpApiStatus: 429 },
) {
	/** Worded from the wait, so a page can show it as is. */
	override get message() {
		return this.retryAfterSeconds === undefined
			? "Too many tries. Wait a little and try again."
			: `Too many tries. Try again in ${this.retryAfterSeconds} seconds.`;
	}
}

/**
 * The App, or a service it calls, is unavailable: try again after
 * `retryAfterSeconds`. `space down` answers with one; a handler can too, with a
 * `message` naming what is down. Without one, a page shows the Kit's words.
 */
export class ServiceUnavailable extends Schema.TaggedError<ServiceUnavailable>()(
	"ServiceUnavailable",
	{
		message: Schema.optional(Schema.String),
		retryAfterSeconds: Schema.optional(Schema.Number),
	},
	{ httpApiStatus: 503 },
) {}

export type HttpError =
	| BadRequest
	| Unauthorized
	| Forbidden
	| NotFound
	| Conflict
	| PayloadTooLarge
	| UnsupportedMediaType
	| TooManyRequests
	| ServiceUnavailable;

const HTTP_ERRORS = {
	BadRequest,
	Unauthorized,
	Forbidden,
	NotFound,
	Conflict,
	PayloadTooLarge,
	UnsupportedMediaType,
	TooManyRequests,
	ServiceUnavailable,
} as const;

export const isHttpError = (error: unknown): error is HttpError =>
	typeof error === "object" &&
	error !== null &&
	"_tag" in error &&
	Object.hasOwn(HTTP_ERRORS, (error as { _tag: string })._tag);

const annotatedStatus = SchemaAST.resolveAt<number>("httpApiStatus");

/** The status an error class declares with its `httpApiStatus` annotation; 500 when it has none. */
export const statusOf = (schema: Schema.Top): number => annotatedStatus(schema.ast) ?? 500;

/** The HTTP status for an error: its class's for an {@link HttpError}, 500 for anything else. */
export const httpStatus = (error: unknown): number =>
	isHttpError(error) ? statusOf(HTTP_ERRORS[error._tag]) : 500;

/**
 * A problem in the app's own files (config, conventions, env) that the author
 * can fix. `code` is stable, so tools can match on it.
 */
export class SpaceError extends Schema.TaggedError<SpaceError>()("SpaceError", {
	code: Schema.String,
	message: Schema.String,
	hint: Schema.optional(Schema.String),
	file: Schema.optional(Schema.String),
}) {}

/** One line for terminal output: `[CODE] file: message` plus the hint. */
export const formatSpaceError = (error: SpaceError): string => {
	const head = error.file
		? `[${error.code}] ${error.file}: ${error.message}`
		: `[${error.code}] ${error.message}`;
	return error.hint ? `${head}\n  hint: ${error.hint}` : head;
};
