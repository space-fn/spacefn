/**
 * `Form.make(Command)`: an effect/ui `Validation` for a Command's payload, so a
 * form checks each field in the browser with the schema the server decodes,
 * and asks the Command's precheck about the fields only the server can check.
 *
 * ```ts
 * export const SignUpForm = Form.make(SignUp, { mode: "onBlur", precheck: ["email"] });
 *
 * // In the page: the precheck as a debounced query, asked once email passes its own rules.
 * queries: {
 *   precheck: { query: SignUp.precheck, debounce: "300 millis", args: ({ model }) => SignUpForm.precheckArgs(model.form) },
 * },
 * // In view and update:
 * const { fields, value } = SignUpForm.check(model.form, h.queries.precheck);
 * ```
 */
import { Exit, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Validation } from "effect/ui";

import { fieldErrorsOf } from "./define.ts";

type Fields = Schema.Struct.Fields;

/** A form's values: each payload field as the form holds it, encoded. */
export type FormFields<In extends Fields> = { readonly [K in keyof In]: Schema.toEncoded<In[K]> };

type Values<In extends Fields> = Validation.Validation.Values<FormFields<In>>;
type State<In extends Fields> = Validation.State<Values<In>>;

/** What a precheck query answers, or is still loading. */
type PrecheckAnswer = AsyncResult.AsyncResult<
	{ readonly [x: string]: ReadonlyArray<string> },
	unknown
>;

export interface FormOptions<In extends Fields, Pre extends keyof In & string> {
	/** When a field shows its result; see effect/ui `Validation.Mode`. Default `"onBlur"`. */
	readonly mode?: Validation.Mode;
	/** The message of an empty required field, per field. Default "Required". */
	readonly required?: { readonly [K in keyof In]?: string };
	/** The fields the Command's precheck answers on: `precheckArgs` sends them, once they pass. */
	readonly precheck?: ReadonlyArray<Pre>;
}

export interface Form<
	In extends Fields,
	Pre extends keyof In & string,
> extends Validation.Validation<FormFields<In>> {
	/** The Command's payload fields, for `Ui.form` to draw. */
	readonly fields: In;
	/**
	 * The precheck query's args: the `precheck` fields, once each is filled
	 * in and passes its own rules; `undefined` until then, so it isn't asked.
	 */
	readonly precheckArgs: (state: State<In>) => { readonly [K in Pre]: Values<In>[K] } | undefined;
	/** `validate`, with the precheck's answer as the `precheck` fields' checks. */
	readonly check: (state: State<In>, answer?: PrecheckAnswer) => Validation.Validated<Values<In>>;
}

/**
 * `field` as the form holds it: encoded, without its own checks, so a form
 * not filled in yet (a NonEmptyString at "") still encodes with the page's state.
 * The checks run as the field's rule instead.
 */
const heldAs = (field: Schema.Constraint): Schema.Top => {
	const { ast } = Schema.toEncoded(field as Schema.Top);
	if (ast.checks === undefined) return Schema.toEncoded(field as Schema.Top);
	const unchecked = Object.assign(Object.create(Object.getPrototypeOf(ast) as object), ast, {
		checks: undefined,
	}) as typeof ast;
	return Schema.make(unchecked);
};

const isOptional = (field: Schema.Constraint) => field.ast.context?.isOptional === true;

/** The first message `field`'s schema gives for `value`, or none. */
const messageOf = (field: Schema.Constraint) => {
	const decode = Schema.decodeUnknownExit(
		Schema.Struct({ value: field }) as unknown as Schema.Codec<unknown>,
	);
	return (value: unknown): string | undefined => {
		const exit = decode({ value });
		if (Exit.isSuccess(exit)) return undefined;
		const error = exit.cause.reasons.find((reason) => reason._tag === "Fail");
		return error
			? (fieldErrorsOf(error.error as Schema.SchemaError).fields.value?.[0] ?? "Invalid")
			: "Invalid";
	};
};

/**
 * A `Validation` of `command`'s payload: each field required unless
 * optional, and checked by its schema, with the schema's message.
 */
export const make = <
	C extends { readonly fields: Fields },
	const Pre extends keyof C["fields"] & string = never,
>(
	command: C,
	options: FormOptions<C["fields"], Pre> = {},
): Form<C["fields"], Pre> => {
	const fields = command.fields;
	const spec = Object.fromEntries(
		Object.entries(fields).map(([name, field]) => {
			const message = messageOf(field);
			return [
				name,
				{
					value: heldAs(field),
					// An optional field the form leaves out is empty too.
					isEmpty: (value: unknown) =>
						value === undefined ||
						value === null ||
						value === "" ||
						(Array.isArray(value) && value.length === 0),
					...(isOptional(field)
						? {}
						: {
								required:
									(options.required as Record<string, string> | undefined)?.[name] ?? "Required",
							}),
					rules: [
						[
							(value: unknown) => message(value) === undefined,
							(value: unknown) => message(value) ?? "",
						],
					],
				},
			];
		}),
	);
	const validation = Validation.make(spec as never, {
		mode: options.mode ?? "onBlur",
	}) as unknown as Validation.Validation<FormFields<C["fields"]>>;
	const precheck = options.precheck ?? [];
	return Object.assign(validation, {
		fields,
		precheckArgs: (state: State<C["fields"]>) =>
			precheck.length > 0 && precheck.every((name) => validation.passes(state, name as never))
				? (Object.fromEntries(
						precheck.map((name) => [name, (state.values as Record<string, unknown>)[name]]),
					) as never)
				: undefined,
		check: (state: State<C["fields"]>, answer?: PrecheckAnswer) =>
			validation.validate(
				state,
				answer === undefined
					? undefined
					: (Object.fromEntries(
							precheck.map((name) => [
								name,
								// Only a field that passes was asked about; the others show their own errors.
								validation.passes(state, name as never)
									? AsyncResult.map(answer, (errors) => errors[name] ?? [])
									: undefined,
							]),
						) as never),
			),
	});
};

/** Forms bound to Commands: `Form.make(Command, { mode, precheck })`. */
export const Form = { make } as const;
