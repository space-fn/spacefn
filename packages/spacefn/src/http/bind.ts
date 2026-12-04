import { Context, Effect, Predicate } from "effect";

import { Forbidden, NotFound, Unauthorized } from "../errors.ts";
import type { RawParams } from "../ui/page.ts";
import { bindParams, type Bindings } from "../ui/params.ts";
import { firstOf } from "./api.ts";

type Implementation = (payload: unknown) => Parameters<typeof firstOf>[0];

const refused = (error: unknown): error is Unauthorized | Forbidden =>
	Predicate.isTagged(error, "Unauthorized") || Predicate.isTagged(error, "Forbidden");

/**
 * Binds a route's params on the server: each Query param run with the App's
 * implementation, each Schema param decoded. One that names nothing, or a Query
 * that fails, is a 404; a Query the user may not run keeps its 401 or 403.
 */
export const bindRoute = (
	bindings: Bindings,
	raw: RawParams,
): Effect.Effect<Record<string, unknown>, NotFound | Unauthorized | Forbidden> =>
	Effect.gen(function* () {
		const context = yield* Effect.context<never>();
		return yield* bindParams(bindings, raw, (binding, payload) =>
			firstOf(
				Context.get(
					context as Context.Context<any>,
					binding.query as unknown as Context.Key<any, Implementation>,
				)(payload),
			),
		);
	}).pipe(
		Effect.mapError((error) =>
			refused(error) ? error : new NotFound({ message: "No such resource" }),
		),
	);
