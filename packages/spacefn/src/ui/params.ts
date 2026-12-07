/**
 * `.params` of a Page or Endpoint: each path segment bound to a Query, which
 * loads the record, or to a Schema, which decodes the string. Either failing
 * makes the URL name nothing: a 404.
 */
import { Effect, Option, Schema } from "effect";
import type { Query as UiQuery } from "effect/ui";

import { apiInfo } from "./define.ts";

/** A Query whose payload is `{ [param]: ... }`, or a Schema from the segment's string. */
export type Binding = UiQuery.Query<any, any, any> | Schema.Codec<any, string, never, never>;

export type Bindings = { readonly [name: string]: Binding };

/** The value a binding gives: the Query's result, or the decoded segment. */
export type BoundValue<B> =
	B extends UiQuery.Query<any, infer A, any> ? A : B extends Schema.Top ? B["Type"] : never;

export type BoundParams<P extends Bindings> = { readonly [K in keyof P]: BoundValue<P[K]> };

/** A Query binding, with the payload schema its segment decodes through. */
export interface QueryBinding {
	readonly name: string;
	readonly query: UiQuery.Query<any, any, any> & ((...args: never) => unknown);
	readonly payload: Schema.Top;
}

export const queryBinding = (name: string, binding: Binding): QueryBinding | undefined => {
	const info = apiInfo(binding);
	return info?.kind === "query"
		? { name, query: binding as QueryBinding["query"], payload: info.payload }
		: undefined;
};

/**
 * The Query's payload from the path's params, decoded by its schema, or `None`. It
 * gets every segment, so `issues/[ref]` under `w/[workspace]` can bind `ref` to a
 * Query whose payload is `{ workspace, ref }`.
 */
export const queryPayload = (
	binding: QueryBinding,
	raw: Readonly<Record<string, string | undefined>>,
) => Schema.decodeUnknownOption(binding.payload as Schema.Codec<unknown, unknown>)(raw);

/** A Schema binding's value for a segment, or `None`. */
export const decodeSegment = (schema: Schema.Top, segment: string | undefined) =>
	Schema.decodeUnknownOption(schema as Schema.Codec<unknown, unknown>)(segment);

/**
 * Binds raw path params: Schema params decoded, Query params run with `run`.
 * Fails with `undefined` when any of them names nothing.
 */
export const bindParams = <E, R>(
	bindings: Bindings,
	raw: Readonly<Record<string, string | undefined>>,
	run: (binding: QueryBinding, payload: unknown) => Effect.Effect<unknown, E, R>,
): Effect.Effect<Record<string, unknown>, E | undefined, R> =>
	Effect.gen(function* () {
		const bound: Record<string, unknown> = {};
		for (const [name, binding] of Object.entries(bindings)) {
			const query = queryBinding(name, binding);
			if (query) {
				const payload = queryPayload(query, raw);
				if (Option.isNone(payload)) return yield* Effect.fail(undefined);
				bound[name] = yield* run(query, payload.value);
				continue;
			}
			const value = decodeSegment(binding as Schema.Top, raw[name]);
			if (Option.isNone(value)) return yield* Effect.fail(undefined);
			bound[name] = value.value;
		}
		return bound;
	});
