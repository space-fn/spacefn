import { Cause, Effect } from "effect";
import { HttpServerResponse } from "effect/http";

import { SpaceError } from "../errors.ts";
import type { ErrorPageStatus, ManifestErrorPage, Unchecked } from "../manifest.ts";
import { errorPageResponse, toResponse, type HtmlErrorPages } from "./respond.ts";
import { isEndpoint, type Endpoint } from "./route.ts";

/** Each Error page's GET Endpoint by its status. Fails at startup on one that isn't an `anyone` GET. */
export const errorPagesOf = (
	pages: readonly Unchecked<ManifestErrorPage>[] | undefined,
): Effect.Effect<ReadonlyMap<ErrorPageStatus, Endpoint>, SpaceError> =>
	Effect.gen(function* () {
		const found = new Map<ErrorPageStatus, Endpoint>();
		for (const page of pages ?? []) {
			const endpoint = (page.module as { default?: unknown }).default;
			if (
				!isEndpoint(endpoint) ||
				endpoint.method !== "GET" ||
				endpoint.options.access !== "anyone"
			)
				return yield* new SpaceError({
					code: "ROUTE_EXPORT",
					message: "An Error page's default export is not a GET Endpoint anyone may see",
					hint: 'Export one with: export default Endpoint.get({ access: "anyone" }).handle(() => html`...`)',
					file: page.file,
				});
			found.set(page.status as ErrorPageStatus, endpoint);
		}
		return found;
	});

/**
 * The App's Error pages: its own for the statuses it has one for, the Kit's
 * for the rest, and the Kit's again when its own fails. In `space dev` an
 * unhandled failure shows its cause instead of `_500`.
 */
export const htmlErrorPages = (
	pages: ReadonlyMap<number, Endpoint>,
	dev: boolean,
): HtmlErrorPages => ({
	has: (status) => pages.has(status),
	render: (status, { message, cause }) => {
		if (dev && cause) return Effect.succeed(errorPageResponse(500, undefined, Cause.pretty(cause)));
		const page = pages.get(status);
		if (!page) return Effect.succeed(errorPageResponse(status, message));
		return page.handler({ params: {}, query: undefined, body: undefined, user: undefined }).pipe(
			Effect.flatMap(toResponse),
			Effect.map((response) => HttpServerResponse.setStatus(response, status)),
			Effect.catchCause((failed) =>
				Cause.hasInterruptsOnly(failed)
					? Effect.failCause(failed as Cause.Cause<never>)
					: Effect.as(
							Effect.logError(`The Error page for ${status} failed`, failed),
							errorPageResponse(status, message),
						),
			),
		) as Effect.Effect<HttpServerResponse.HttpServerResponse>;
	},
});
