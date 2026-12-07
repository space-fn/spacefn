import { Config, Context, Effect, Layer, Option, type Redacted, type Schema } from "effect";

import { SpaceError } from "./errors.ts";
import {
	INFRA,
	resourceInfo,
	type Resource,
	type ResourceId,
	type ResourceInfo,
} from "./resource.ts";

type Options<A> = { readonly default?: A; readonly optional?: boolean };
type Read<A, O> = O extends { readonly optional: true } ? A | undefined : A;

export interface EnvInfo<Name extends string = string> extends ResourceInfo<"env", Name> {
	/** Passed to the Platform as a secret: a Worker secret on Cloudflare. */
	readonly secret: boolean;
}

/**
 * One env variable, a **Resource** declared in `infra/env.ts`: `yield* Greeting`
 * reads its value. An App receives it only when it lists it in `uses`.
 */
export type EnvVar<Name extends string, A> = Context.Service<ResourceId<`env:${Name}`>, A> &
	Resource<EnvInfo<Name>> & {
		readonly config: Config.Config<A>;
		/** Reads the variable from the Platform's ConfigProvider, failing with ENV_INVALID. */
		readonly layer: Layer.Layer<ResourceId<`env:${Name}`>, SpaceError>;
	};

const make = <const Name extends string, A>(
	name: Name,
	config: Config.Config<A>,
	secret: boolean,
): EnvVar<Name, A> => {
	const service = Context.Service<ResourceId<`env:${Name}`>, A>(`spacefn/env/${name}`);
	const layer = Layer.effect(
		service,
		Effect.gen(function* () {
			return yield* config;
		}).pipe(
			Effect.mapError(
				(cause) =>
					new SpaceError({
						code: "ENV_INVALID",
						message: `Invalid environment variable ${name}: ${cause.message}`,
						file: "infra/env.ts",
						hint: "Set it in .env.<stage> (Worker vars/secrets on Cloudflare, process env on Node) or give it a default.",
					}),
			),
		),
	);
	return Object.assign(service, {
		[INFRA]: resourceInfo("env", name, { secret }),
		config,
		layer,
	});
};

const field =
	<A>(read: (name: string) => Config.Config<A>) =>
	<const Name extends string, const O extends Options<A> = {}>(
		name: Name,
		options?: O,
	): EnvVar<Name, Read<A, O>> => {
		let config = read(name) as Config.Config<Read<A, O>>;
		if (options?.default !== undefined)
			config = Config.withDefault(config, options.default as Read<A, O>);
		else if (options?.optional)
			config = config.pipe(Config.option, Config.map(Option.getOrUndefined)) as Config.Config<
				Read<A, O>
			>;
		return make(name, config, false);
	};

/**
 * Env variables, each a Resource of its own. Values come from the Platform's
 * ConfigProvider: Worker vars and secrets on Cloudflare, process env on Node,
 * `testApp`'s `env` in tests. A missing or invalid value fails at boot with a
 * SpaceError naming the variable.
 *
 * ```ts
 * // infra/env.ts
 * export const Greeting = Env.string("GREETING", { default: "Hello" });
 * export const ApiKey = Env.secret("API_KEY");
 * ```
 */
export const Env = {
	string: field(Config.String),
	number: field(Config.Number),
	int: field(Config.Int),
	boolean: field(Config.Boolean),
	url: field(Config.URL),
	/** A secret: its value is `Redacted`, so it never shows up in logs or errors. */
	secret: <const Name extends string, const O extends { readonly optional?: boolean } = {}>(
		name: Name,
		options?: O,
	): EnvVar<Name, Read<Redacted.Redacted<string>, O>> => {
		const config = Config.Redacted(name);
		return make(
			name,
			(options?.optional
				? config.pipe(Config.option, Config.map(Option.getOrUndefined))
				: config) as Config.Config<Read<Redacted.Redacted<string>, O>>,
			true,
		);
	},
	/** Any Effect Schema that decodes from the variable's string value. */
	schema: <const Name extends string, A>(
		name: Name,
		schema: Schema.ConstraintCodec<A, unknown>,
		options?: Options<A>,
	): EnvVar<Name, A> => field<A>((n) => Config.schema(schema, n))(name, options) as EnvVar<Name, A>,
	/** The layers of several variables as one, e.g. for a test. */
	layer: <const Vars extends readonly { readonly layer: Layer.Layer<any, SpaceError> }[]>(
		...vars: Vars
	): Layer.Layer<Layer.Success<Vars[number]["layer"]>, SpaceError> =>
		vars.length === 0
			? (Layer.empty as unknown as Layer.Layer<any, SpaceError>)
			: Layer.mergeAll(...(vars.map((v) => v.layer) as [Layer.Layer<any, SpaceError>])),
} as const;
