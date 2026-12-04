import { Redacted } from "effect";

/** Variables by name, each `"plain"` or `"secret"`. */
export type VariableList = Readonly<Record<string, "plain" | "secret">>;

/** A variable to pass: an `Env` Resource's info has this shape. */
export interface Variable {
	readonly name: string;
	readonly secret: boolean;
}

/**
 * The values a deploy passes to an App, read from this process's environment
 * (`space deploy` loads `.env.<stage>`). Secrets come back `Redacted` (Worker
 * secrets on Cloudflare). Unset ones are left out; the App names them when it
 * fails to start. `Stack.make` passes each App the variables it `uses`.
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
