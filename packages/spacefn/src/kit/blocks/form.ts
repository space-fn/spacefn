/**
 * `Ui.form(h, Form, options)`: a form drawn from a Command's payload. Each
 * field gets a control from its schema (text, email, password, number,
 * checkbox or a select of literals), a label and its error. The Page keeps
 * the `Form.make(Command)` state in its Model, as with a hand-made form, so the
 * 422's `FieldErrors` show with `Form.reject(state, error.fields)` and the
 * precheck's answer on blur.
 *
 * ```ts
 * Ui.form(h, SignUpForm, {
 *   state: model.form,
 *   precheck: h.queries.precheck,
 *   onChange: (field, value) => Message.Changed({ field, value }),
 *   onBlur: (field) => Message.Left({ field }),
 *   onSubmit: Message.Submitted(),
 *   submit: "Create account",
 *   fields: { password: { label: "Password, 12 characters or more", autocomplete: "new-password" } },
 * })
 * ```
 */
import { Schema, SchemaAST } from "effect";
import type { AsyncResult } from "effect/reactivity";
import type { Validation, View } from "effect/ui";

import type { Form, FormFields } from "../../ui/form.ts";
import * as Ui from "../builders.ts";
import type { SelectOption } from "../components/select/select.ts";
import type { H } from "../core/effect.ts";
import { kitText } from "../lang.ts";

type Fields = Schema.Struct.Fields;
type Values<In extends Fields> = Validation.Validation.Values<FormFields<In>>;
type Name<In extends Fields> = keyof In & string;

/** What one field of `Ui.form` gives a custom `view`. */
export interface FormFieldView<In extends Fields, M> {
	readonly name: Name<In>;
	/** The control's id; the label's `for`. */
	readonly id: string;
	readonly label: string;
	readonly field: Validation.Field<Values<In>[Name<In>]>;
	/** The first error to show, if any. */
	readonly error: string | undefined;
	/** The error's id, for the control's `aria-describedby`. */
	readonly errorId: string;
	readonly onChange: (value: Values<In>[Name<In>]) => M;
	readonly onBlur: M;
}

/** How to draw one field, over what its schema gives. */
export interface FormFieldOptions<In extends Fields, M> {
	/** Default: the schema's `title`, else the field's name in words. */
	readonly label?: string;
	/** Default: the schema's `description`. */
	readonly description?: string;
	/**
	 * An input's `type`: `"email"`, `"password"`, `"url"`, … Default from the
	 * schema and name. `"date"`, `"datetime-local"` and `"time"` draw the Kit's
	 * own date field and time picker, not the browser's.
	 */
	readonly type?: string;
	readonly autocomplete?: string;
	readonly placeholder?: string;
	/** A textarea of this many rows instead of an input. */
	readonly rows?: number;
	/** The textarea grows and shrinks with its text, from `rows` up. */
	readonly autoGrow?: boolean;
	/** With `autoGrow`, the most lines the textarea grows to before it scrolls. */
	readonly maxRows?: number;
	/** A select's options, over the schema's literals. */
	readonly options?: ReadonlyArray<SelectOption>;
	/** Draws the field yourself. */
	readonly view?: (field: FormFieldView<In, M>) => View.Content<M>;
}

export interface FormBlockOptions<In extends Fields, M> {
	/** Tells two forms on one Page apart, for their ids. */
	readonly key?: string;
	readonly state: Validation.State<Values<In>>;
	/** The precheck query, as `h.queries.<name>`, for the fields `Form.make` names. */
	readonly precheck?: AsyncResult.AsyncResult<
		{ readonly [x: string]: ReadonlyArray<string> },
		unknown
	>;
	readonly onChange: (field: Name<In>, value: Values<In>[Name<In>]) => M;
	readonly onBlur: (field: Name<In>) => M;
	readonly onSubmit: M;
	/** Disables the submit button and shows a spinner on it. */
	readonly sending?: boolean;
	/** The submit button's text. Default "Save". */
	readonly submit?: string;
	/** An error about the whole form, such as a Command's declared error. */
	readonly error?: string;
	/** Per field: how to draw it, or `false` to leave it out. In payload order. */
	readonly fields?: { readonly [K in Name<In>]?: FormFieldOptions<In, M> | false };
}

const words = (name: string) =>
	name
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/[_-]+/g, " ")
		.toLowerCase()
		.replace(/^./, (c) => c.toUpperCase());

/** The literals a field's schema allows, through an optional's `undefined`. */
const literalsOf = (ast: SchemaAST.AST): ReadonlyArray<string> | undefined => {
	if (ast._tag === "Literal") return [String(ast.literal)];
	if (ast._tag !== "Union") return undefined;
	const all: string[] = [];
	for (const member of ast.types) {
		if (member._tag === "Undefined") continue;
		const literals = literalsOf(member);
		if (literals === undefined) return undefined;
		all.push(...literals);
	}
	return all.length > 0 ? all : undefined;
};

/** A value as a control shows it: empty for none or a number not typed yet. */
const text = (value: unknown) =>
	typeof value === "string"
		? value
		: typeof value === "number" && !Number.isNaN(value)
			? String(value)
			: typeof value === "boolean"
				? String(value)
				: "";

type Control =
	| { readonly kind: "input"; readonly type: string }
	| { readonly kind: "checkbox" }
	| { readonly kind: "select"; readonly options: ReadonlyArray<SelectOption> };

const TYPE_BY_NAME: ReadonlyArray<readonly [RegExp, string]> = [
	[/password/i, "password"],
	[/email/i, "email"],
	[/^(url|website)$|Url$/i, "url"],
	[/^(phone|tel)$/i, "tel"],
];

const controlOf = (field: Schema.Top, name: string): Control => {
	const encoded = Schema.toEncoded(field).ast;
	const literals = literalsOf(encoded);
	if (literals)
		return { kind: "select", options: literals.map((value) => ({ value, label: words(value) })) };
	if (encoded._tag === "Boolean") return { kind: "checkbox" };
	if (encoded._tag === "Number") return { kind: "input", type: "number" };
	return { kind: "input", type: TYPE_BY_NAME.find(([test]) => test.test(name))?.[1] ?? "text" };
};

const draw = <M>(
	h: H<M>,
	field: FormFieldView<any, M>,
	o: FormFieldOptions<any, M>,
	control: Control,
	description: string | undefined,
) => {
	const descriptionId = `${field.id}-description`;
	const invalid = field.error !== undefined;
	const describedBy =
		[description ? descriptionId : undefined, invalid ? field.errorId : undefined]
			.filter(Boolean)
			.join(" ") || undefined;
	const aria = { "aria-describedby": describedBy };
	const value = field.field.value as unknown;
	const blur = field.onBlur;
	const type = o.type ?? (control.kind === "input" ? control.type : "text");
	// The Kit draws its own date and time controls; the browser's differ by browser and by system.
	const segmented = {
		id: field.id,
		name: field.name,
		value: text(value),
		required: field.field.required,
		invalid,
		onInput: (typed: string) => field.onChange(typed as never),
	};
	const timed =
		o.options || o.rows !== undefined || control.kind !== "input"
			? undefined
			: type === "time"
				? Ui.timePicker(h, segmented)
				: type === "date" || type === "datetime-local"
					? Ui.dateField(h, { ...segmented, time: type === "datetime-local" })
					: undefined;
	const controlView = timed
		? timed.attrs(aria).on("focusout", blur)
		: control.kind === "checkbox"
			? Ui.checkbox(h, { id: field.id, name: field.name })
					.attrs(aria)
					.checked(value === true)
					.on("change", ({ checked }) => field.onChange(checked as never))
					.on("blur", blur)
			: control.kind === "select" || o.options
				? Ui.select(h, {
						id: field.id,
						name: field.name,
						options: o.options ?? (control.kind === "select" ? control.options : []),
						value: text(value),
						placeholder: o.placeholder ?? (field.field.required ? undefined : "—"),
						invalid,
					})
						.attrs(aria)
						.on("change", ({ value: picked }) => field.onChange(picked as never))
						.on("blur", blur)
				: o.rows !== undefined
					? Ui.textarea(h, {
							id: field.id,
							name: field.name,
							rows: o.rows,
							autoGrow: o.autoGrow,
							maxRows: o.maxRows,
							placeholder: o.placeholder,
							invalid,
						})
							.attrs({ ...aria, autocomplete: o.autocomplete })
							.value(text(value))
							.on("input", ({ value: typed }) => field.onChange(typed as never))
							.on("blur", blur)
					: Ui.input(h, {
							id: field.id,
							name: field.name,
							type,
							placeholder: o.placeholder,
							invalid,
						})
							.attrs({ ...aria, autocomplete: o.autocomplete })
							.value(text(value))
							.on("input", ({ value: typed }) =>
								field.onChange(
									(control.kind === "input" && control.type === "number"
										? typed === ""
											? undefined
											: Number(typed)
										: typed) as never,
								),
							)
							.on("blur", blur);
	const label = Ui.fieldLabel(h, { for: field.id }).children(field.label);
	return Ui.field(h, {
		invalid,
		orientation: control.kind === "checkbox" ? "horizontal" : undefined,
	}).children(
		...(control.kind === "checkbox" ? [controlView, label] : [label, controlView]),
		description ? Ui.fieldDescription(h, { id: descriptionId }).children(description) : null,
		invalid ? Ui.fieldError(h, { id: field.errorId }).children(field.error!) : null,
		field.field._tag === "Validating"
			? Ui.fieldDescription(h).attrs({ "aria-live": "polite" }).children(kitText("form.checking"))
			: null,
	);
};

/** A form for a Command's payload: one field per payload field, then a submit button. */
export const form = <In extends Fields, Pre extends Name<In>, M>(
	h: H<M>,
	of: Form<In, Pre>,
	o: FormBlockOptions<In, M>,
) => {
	const { fields } = of.check(o.state, o.precheck);
	const overrides = (o.fields ?? {}) as Record<string, FormFieldOptions<In, M> | false | undefined>;
	const prefix = o.key ? `${o.key}-` : "";
	const drawn = Object.entries(of.fields).flatMap(
		([name, schema]): ReadonlyArray<View.Content<M>> => {
			const own = overrides[name];
			if (own === false) return [];
			const options = own ?? {};
			const field = (fields as Record<string, Validation.Field<any>>)[name]!;
			const id = h.id(`${prefix}${name}`);
			const view: FormFieldView<In, M> = {
				name: name as Name<In>,
				id,
				label: options.label ?? SchemaAST.resolveTitle(schema.ast) ?? words(name),
				field,
				error: field._tag === "Invalid" ? field.errors[0] : undefined,
				errorId: `${id}-error`,
				onChange: (value) => o.onChange(name as Name<In>, value),
				onBlur: o.onBlur(name as Name<In>),
			};
			if (options.view) return [options.view(view)];
			return [
				draw(
					h,
					view,
					options,
					controlOf(schema as Schema.Top, name),
					options.description ?? SchemaAST.resolveDescription(schema.ast),
				),
			];
		},
	);
	return h.form
		.class("ui-form")
		.attrs({ novalidate: "", "aria-busy": o.sending ? "true" : undefined })
		.on("submit", o.onSubmit)
		.children(
			o.error
				? Ui.alert(h, { variant: "destructive" })
						.attrs({ role: "alert" })
						.children(Ui.alertDescription(h).children(o.error))
				: null,
			...drawn,
			Ui.button(h, { type: "submit" })
				.attrs({ disabled: o.sending ? "" : undefined })
				.children(o.sending ? Ui.spinner(h) : null, o.submit ?? kitText("form.save")),
		);
};
