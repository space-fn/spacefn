/**
 * `spacefn/errors`: the HTTP errors. A handler fails with one and the client
 * gets its status; a Page or a test catches it by its tag. Safe in the browser.
 *
 * ```ts
 * import { NotFound } from "spacefn/errors";
 * yield* Effect.fail(new NotFound({ message: "No such issue" }));
 * ```
 */
export {
	BadRequest,
	Conflict,
	Forbidden,
	httpStatus,
	isHttpError,
	NotFound,
	PayloadTooLarge,
	ServiceUnavailable,
	TooManyRequests,
	Unauthorized,
	UnsupportedMediaType,
	type HttpError,
} from "./http/errors.ts";
