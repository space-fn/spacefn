import { ConfigProvider, Effect, Redacted, type Config } from "effect";

/** Set by `space deploy`, so the Stack refuses a deploy with a variable an App needs unset. */
export const DEPLOYING = "SPACE_DEPLOYING";

/** Variables by name, each `"plain"` or `"secret"`. */
export type VariableList = Readonly<Record<string, "plain" | "secret">>;

/** A variable to pass: an `Env` Resource's info has this shape. */
export interface Variable {
	readonly name: string;
	readonly secret: boolean;
}

/**
 * The values a deploy passes to an App, read from this process's environment
 * (`space deploy` loads `.env.<stage>` into it). Secrets come back `Redacted`
 * (Worker secrets on Cloudflare). Unset ones are left out: {@link unreadable}
 * names those an App can't start without. `Stack.make` passes each App the
 * variables it `uses`.
 *
 * ```ts
 * variables({ SENTRY_DSN: "secret" })
 * ```
 */
export const variables = (
	from: readonly Variable[] | VariableList,
	environment: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string | Redacted.Redacted<string>> => {
	const wanted: readonly Variable[] = Array.isArray(from)
		? from
		: Object.entries(from as VariableList).map(([name, kind]) => ({
				name,
				secret: kind === "secret",
			}));
	const values: Record<string, string | Redacted.Redacted<string>> = {};
	for (const { name, secret } of wanted) {
		const value = environment[name];
		if (value !== undefined) values[name] = secret ? Redacted.make(value) : value;
	}
	return values;
};

/**
 * The variables an App would fail to read at start from this environment:
 * unset with no default and not optional, or a value its type refuses. Each
 * comes with the reason, as the App's own ENV_INVALID would give it.
 */
export const unreadable = (
	from: readonly { readonly name: string; readonly config: Config.Config<unknown> }[],
	environment: Readonly<Record<string, string | undefined>> = process.env,
): Effect.Effect<readonly { readonly name: string; readonly reason: string }[]> => {
	const provider = ConfigProvider.fromEnvRecord({ ...environment });
	return Effect.forEach(from, ({ name, config }) =>
		config.parse(provider).pipe(
			Effect.match({
				onSuccess: () => [],
				onFailure: (error) => [{ name, reason: error.message }],
			}),
		),
	).pipe(Effect.map((found) => found.flat()));
};
