import { Effect, type Schema } from "effect";

/** A Model class as a factory sees it: its insert fields and `create`. */
interface Creatable {
	readonly insert: Schema.Top;
	readonly create: (input: never) => Effect.Effect<unknown, unknown, unknown>;
}

type Input<C extends Creatable> = C["insert"]["~type.make.in"];
type Created<C extends Creatable> = ReturnType<C["create"]>;
type Attributes<C extends Creatable> = Partial<Input<C>> | ((n: number) => Partial<Input<C>>);

export interface FactoryOptions<C extends Creatable, S> {
	/** A row's insert fields; `n` counts up from 1 for each row the factory makes. */
	readonly definition: Input<C> | ((n: number) => Input<C>);
	/** Named changes to the definition, picked with `.state("closed")`. */
	readonly states?: S;
}

export interface Factory<C extends Creatable, S> {
	/** The same factory with the named states applied, in order. */
	readonly state: (...names: readonly (keyof S & string)[]) => Factory<C, S>;
	/** A row's insert fields without saving it. */
	readonly make: (overrides?: Partial<Input<C>>) => Input<C>;
	/** Saves one row. */
	readonly create: (overrides?: Partial<Input<C>>) => Created<C>;
	/** Saves `count` rows, one after another. */
	readonly createMany: (
		count: number,
		overrides?: Partial<Input<C>>,
	) => Effect.Effect<
		readonly Effect.Success<Created<C>>[],
		Effect.Error<Created<C>>,
		Effect.Services<Created<C>>
	>;
}

/**
 * Builds rows of a Model for tests and seeds:
 *
 * ```ts
 * export const ShopFactory = Model.factory(Shop, {
 * 	definition: (n) => ({ slug: `shop-${n}`, name: `Shop ${n}` }),
 * 	states: { closed: { open: false } },
 * });
 * yield* ShopFactory.state("closed").create();
 * ```
 */
export const factory = <C extends Creatable, const S extends Record<string, Attributes<C>> = {}>(
	model: C,
	options: FactoryOptions<C, S>,
): Factory<C, S> => {
	let sequence = 0;
	const at = <A>(value: A | ((n: number) => A), n: number): A =>
		typeof value === "function" ? (value as (n: number) => A)(n) : value;
	const build = (states: readonly (keyof S & string)[]): Factory<C, S> => {
		const make = (overrides: Partial<Input<C>> = {}) => {
			const n = ++sequence;
			let input = { ...(at(options.definition, n) as object) } as Record<string, unknown>;
			for (const name of states) {
				const state = options.states?.[name];
				if (state === undefined) throw new Error(`No factory state named ${name}`);
				input = { ...input, ...(at(state as Attributes<C>, n) as object) };
			}
			return { ...input, ...(overrides as object) } as Input<C>;
		};
		const create = (overrides?: Partial<Input<C>>) =>
			model.create(make(overrides) as never) as Created<C>;
		return {
			state: (...names) => build([...states, ...names]),
			make,
			create,
			createMany: (count, overrides) =>
				Effect.forEach(Array.from({ length: count }), () => create(overrides)) as never,
		};
	};
	return build([]);
};
