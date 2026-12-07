import { el, slot, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";
import { checkboxNode } from "../checkbox/checkbox.ts";
import { fieldLabelNode, fieldNode, inputNode } from "../field/field.ts";
import { passwordNode } from "../input-group/fields.ts";

interface AuthOptions {
	/** The prefix of its fields' ids, `login` or `signup` by default. */
	readonly id?: string;
	/** Where the form posts; the page's own URL by default. */
	readonly action?: string;
	readonly title?: string;
	readonly description?: string;
	/** The email to fill in again, after a failed try. */
	readonly email?: string;
	/** What went wrong with the last try, shown above the fields. */
	readonly error?: string;
	/** Buttons for social sign-in, above an `or` line. */
	readonly providers?: unknown;
	/** Under the form, such as a link to sign up instead. */
	readonly footer?: unknown;
	/** The submit button's words. */
	readonly submit?: string;
}

export interface LoginOptions extends AuthOptions {
	/** A `Remember me` box, named `remember`; on by default. */
	readonly remember?: boolean;
	/** Where `Forgot password?` leads; no link without it. */
	readonly forgotHref?: string;
}

export interface SignupOptions extends AuthOptions {
	/** A `Name` field, named `name`; on by default. */
	readonly askName?: boolean;
	/** A second password, named `password_confirmation`. */
	readonly confirm?: boolean;
	/** The words beside a required box, named `terms`, such as a link to the terms. */
	readonly terms?: unknown;
}

const field = (id: string, label: string, control: Node, extra?: Node | false) => {
	const text = el("label", fieldLabelNode({ for: id }).attrs, label);
	return el(
		"div",
		{ ...fieldNode().attrs, class: "ui-field ui-auth-field" },
		extra ? el("div", { class: "ui-auth-label-row" }, text, extra) : text,
		control,
	);
};

const check = (box: Node, label: unknown) =>
	el("label", { class: "ui-auth-check" }, box, el("span", {}, slot(label)));

const form = (
	kind: "login" | "signup",
	o: AuthOptions,
	defaults: { readonly title: string; readonly submit: string },
	fields: ReadonlyArray<Node | false>,
): Node =>
	el(
		"form",
		{ class: "ui-auth", "data-kind": kind, method: "post", action: o.action },
		el(
			"div",
			{ class: "ui-auth-header" },
			el("h1", { class: "ui-auth-title" }, o.title ?? defaults.title),
			o.description !== undefined && el("p", { class: "ui-auth-description" }, o.description),
		),
		o.providers !== undefined && [
			el("div", { class: "ui-auth-providers" }, slot(o.providers)),
			el(
				"div",
				{ class: "ui-auth-divider", role: "separator" },
				el("span", {}, kitText("auth.or")),
			),
		],
		o.error !== undefined && el("p", { class: "ui-auth-error", role: "alert" }, o.error),
		el("div", { class: "ui-auth-fields" }, fields),
		el(
			"button",
			{ type: "submit", class: "ui-button ui-auth-submit" },
			o.submit ?? defaults.submit,
		),
		o.footer !== undefined && el("div", { class: "ui-auth-footer" }, slot(o.footer)),
	);

const emailField = (id: string, o: AuthOptions) =>
	field(
		`${id}-email`,
		kitText("auth.email"),
		inputNode({
			type: "email",
			name: "email",
			id: `${id}-email`,
			...(o.email === undefined ? {} : { value: o.email }),
			placeholder: "you@example.com",
			autocomplete: "email",
			required: true,
			invalid: o.error !== undefined,
		}),
	);

/**
 * A sign-in card: email, password with a show button, `Remember me` and a
 * `Forgot password?` link, posting `email`, `password` and `remember`. It's
 * markup only: the App checks the password.
 */
export const loginNode = (o: LoginOptions = {}): Node => {
	const id = o.id ?? "login";
	return form("login", o, { title: kitText("auth.signIn"), submit: kitText("auth.signIn") }, [
		emailField(id, o),
		field(
			`${id}-password`,
			kitText("auth.password"),
			passwordNode({ name: "password", id: `${id}-password`, required: true }),
			o.forgotHref !== undefined &&
				el("a", { class: "ui-auth-link", href: o.forgotHref }, kitText("auth.forgotPassword")),
		),
		o.remember !== false &&
			check(
				checkboxNode({ name: "remember", id: `${id}-remember`, value: "1" }),
				kitText("auth.rememberMe"),
			),
	]);
};

/**
 * A sign-up card: name, email, a new password with a show button, its
 * confirmation and the terms box if asked, posting `name`, `email`,
 * `password`, `password_confirmation` and `terms`. It's markup only.
 */
export const signupNode = (o: SignupOptions = {}): Node => {
	const id = o.id ?? "signup";
	return form(
		"signup",
		o,
		{ title: kitText("auth.createAnAccount"), submit: kitText("auth.createAccount") },
		[
			o.askName !== false &&
				field(
					`${id}-name`,
					kitText("auth.name"),
					inputNode({ name: "name", id: `${id}-name`, autocomplete: "name", required: true }),
				),
			emailField(id, o),
			field(
				`${id}-password`,
				kitText("auth.password"),
				passwordNode({
					name: "password",
					id: `${id}-password`,
					autocomplete: "new-password",
					required: true,
				}),
			),
			o.confirm === true &&
				field(
					`${id}-confirm`,
					kitText("auth.confirmPassword"),
					passwordNode({
						name: "password_confirmation",
						id: `${id}-confirm`,
						autocomplete: "new-password",
						required: true,
					}),
				),
			o.terms !== undefined &&
				check(
					checkboxNode({ name: "terms", id: `${id}-terms`, value: "1", required: true }),
					o.terms,
				),
		],
	);
};
