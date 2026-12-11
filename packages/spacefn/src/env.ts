import {
	Config,
	ConfigProvider,
	Context,
	Effect,
	Layer,
	Option,
	Result,
	type Redacted,
	type Schema,
} from "effect";

import { SpaceError } from "./http/errors.ts";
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
 * One env variable, a **Resource** declared in `config/env.ts` on Bun
 * (`infra/env.ts` on Cloudflare): `yield* Greeting` reads its value.
 */
export type EnvVar<Name extends string, A> = Context.Service<ResourceId<`env:${Name}`>, A> &
	Resource<EnvInfo<Name>> & {
		readonly config: Config.Config<A>;
		/** Reads the variable from the Platform's ConfigProvider, failing with ENV_INVALID. */
		readonly layer: Layer.Layer<ResourceId<`env:${Name}`>, SpaceError>;
	};

/** Any {@link EnvVar}, whatever its name and value. */
export type AnyEnvVar = Resource<EnvInfo> & {
	readonly config: Config.Config<any>;
	readonly layer: Layer.Layer<any, SpaceError>;
};

const HINT =
	"Set it in .env or the environment (Laravel Cloud's environment variables on Bun, Worker vars and secrets on Cloudflare) or give it a default.";

/** A ConfigError's message, as one short line: `missing` for an unset variable. */
const reason = (message: string) => {
	const line = (message.split("\n")[0] ?? "").replace(/^(ConfigError\()?(SchemaError\()?/, "");
	return line === "Expected string" ? "missing" : line;
};

/**
 * Reads every variable at once and fails with one SpaceError naming each one
 * that is missing or invalid, so a boot shows them all rather than the first.
 */
const readAll = (vars: readonly AnyEnvVar[]): Layer.Layer<any, SpaceError> =>
	Layer.effectContext(
		Effect.gen(function* () {
			const results = yield* Effect.forEach(vars, (v) =>
				Effect.result(
					Effect.gen(function* () {
						return yield* v.config;
					}),
				),
			);
			const failed = vars.flatMap((v, i) => {
				const result = results[i]!;
				return Result.isFailure(result)
					? [`${v[INFRA].name}: ${reason(result.failure.message)}`]
					: [];
			});
			if (failed.length > 0)
				return yield* new SpaceError({
					code: "ENV_INVALID",
					message: `Missing or invalid environment variables: ${vars
						.filter((_, i) => Result.isFailure(results[i]!))
						.map((v) => v[INFRA].name)
						.join(", ")}\n${failed.map((line) => `  ${line}`).join("\n")}`,
					file: ".env",
					hint: "Set them in .env or the environment (Laravel Cloud's environment variables on Bun, Worker vars and secrets on Cloudflare) or give them defaults.",
				});
			let context = Context.empty() as Context.Context<any>;
			vars.forEach((v, i) => {
				context = Context.add(
					context,
					v as unknown as Context.Key<any, unknown>,
					(results[i] as Result.Success<unknown, never>).success,
				);
			});
			return context;
		}),
	);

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
						file: ".env",
						hint: HINT,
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

/** One `.env.example` line per variable: its default, empty when required or secret. */
export const envExample = (vars: readonly AnyEnvVar[]): Effect.Effect<string> =>
	Effect.forEach(vars, (v) => {
		const { name, secret } = v[INFRA];
		return Effect.result(
			Effect.gen(function* () {
				return yield* v.config;
			}),
		).pipe(
			Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
			Effect.map((read) =>
				secret && Result.isFailure(read)
					? `${name}= # secret`
					: secret
						? `# ${name}= # secret, optional`
						: Result.isFailure(read)
							? `${name}=`
							: read.success === undefined
								? `# ${name}= # optional`
								: `${name}=${String(read.success)}`,
			),
		);
	}).pipe(
		Effect.map((lines) =>
			["# Made by space from config/: declare variables there, not here.", ...lines, ""].join("\n"),
		),
	);

/**
 * Env variables, each a Resource of its own. Values come from the Platform's
 * ConfigProvider: `.env` and the process env on Bun (Laravel Cloud's keys,
 * verbatim), Worker vars and secrets on Cloudflare, `testApp`'s `env` in
 * tests. Missing or invalid values fail at boot with one SpaceError naming
 * every one of them.
 *
 * ```ts
 * // config/env.ts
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
	/**
	 * Several variables as one layer, read together: a failure names every
	 * variable that is missing or invalid. What the App boots with.
	 */
	layer: <const Vars extends readonly AnyEnvVar[]>(
		...vars: Vars
	): Layer.Layer<Layer.Success<Vars[number]["layer"]>, SpaceError> => readAll(vars),
} as const;
