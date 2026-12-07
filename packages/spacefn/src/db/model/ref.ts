import { type Effect, type Option, Predicate, type Schema } from "effect";

/** What `Model.ref` needs of a Model: its key's Schema and how to find a row by it. */
export interface RefModel {
	new (...args: any[]): any;
	readonly name: string;
	readonly primaryKey: string;
	readonly fields: Readonly<Record<string, Schema.Top>>;
	find(key: any): Effect.Effect<Option.Option<any>, any, any>;
}

const RefTypeId = "~spacefn/ModelRef";

/**
 * A Model in a Job's or Event's payload, from `Model.ref(User)`: sent as the
 * row's key and found again when the Job runs.
 */
export interface ModelRef<M extends RefModel = RefModel> {
	readonly [RefTypeId]: M;
}

/**
 * A field of a Job or Event that holds a row of `model`. Only the key is
 * queued; the row is loaded again when the Job runs, so it is current. If
 * the row is gone by then, the Job is dropped and the drop is logged.
 *
 * ```ts
 * export class SendWelcome extends Job.Class<SendWelcome>("SendWelcome")(
 *   { user: Model.ref(User) }, { queue: Emails }, ({ user }) => ...,
 * ) {}
 * ```
 */
export const ref = <M extends RefModel>(model: M): ModelRef<M> => ({ [RefTypeId]: model });

export const isModelRef = (value: unknown): value is ModelRef =>
	Predicate.hasProperty(value, RefTypeId);

export const refModel = (ref: ModelRef): RefModel => ref[RefTypeId];

/** What finding a row of `M` needs: its database. */
export type RefRequirements<M> =
	M extends ModelRef<infer Model>
		? ReturnType<Model["find"]> extends Effect.Effect<any, any, infer R>
			? R
			: never
		: never;
