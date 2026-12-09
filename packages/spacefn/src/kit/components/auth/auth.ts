import { el, slot, type Child, type Node } from "../../core/node.ts";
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
	/** While the form is being sent: the button is turned off. */
	readonly sending?: boolean;
}

export interface LoginOptions extends AuthOptions {
	/** A `Remember me` box, named `remember`; on by default. */
	readonly remember?: boolean;
	/** Where `Forgot password?` leads; no link without it. */
	readonly forgotHref?: string;
	/**
	 * `false` leaves the password out, with `Remember me` and `Forgot password?`:
	 * an email-only card, for a sign-in link.
	 */
	readonly password?: boolean;
	/**
	 * The link was sent: the card shows these words, or `Check your email…` for
	 * `true`, in place of its fields and button.
	 */
	readonly sent?: boolean | string;
}

export interface SignupOptions extends AuthOptions {
	/** A `Name` field, named `name`; on by default. */
	readonly askName?: boolean;
	/** A second password, named `password_confirmation`. */
	readonly confirm?: boolean;
	/** The words beside a required box, named `terms`, such as a link to the terms. */
	readonly terms?: unknown;
}

const field = (id: string, label: string, control: Child, extra?: Node | false) => {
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
	sent?: string,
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
		sent === undefined
			? [
					el("div", { class: "ui-auth-fields" }, fields),
					el(
						"button",
						{
							type: "submit",
							class: "ui-button ui-auth-submit",
							disabled: o.sending === true,
							"aria-busy": o.sending === true ? "true" : undefined,
						},
						o.submit ?? defaults.submit,
					),
				]
			: el("p", { class: "ui-auth-sent", role: "status" }, sent),
		o.footer !== undefined && el("div", { class: "ui-auth-footer" }, slot(o.footer)),
	);

/** The email `<input>`'s attributes, for a Page to draw it with its own events. */
export const authEmailInputNode = (id: string, o: AuthOptions): Node =>
	inputNode({
		type: "email",
		name: "email",
		id: `${id}-email`,
		...(o.email === undefined ? {} : { value: o.email }),
		placeholder: "you@example.com",
		autocomplete: "email",
		required: true,
		invalid: o.error !== undefined,
	});

const emailField = (id: string, o: AuthOptions, input?: unknown) =>
	field(
		`${id}-email`,
		kitText("auth.email"),
		input === undefined ? authEmailInputNode(id, o) : slot(input),
	);

/**
 * A sign-in card: email, password with a show button, `Remember me` and a
 * `Forgot password?` link, posting `email`, `password` and `remember`; or, with
 * `password: false`, the email alone. It's markup only: the App checks the
 * password. A Page passes its own email `<input>` as `input`.
 */
export const loginNode = (o: LoginOptions = {}, input?: unknown): Node => {
	const id = o.id ?? "login";
	const withPassword = o.password !== false;
	return form(
		"login",
		o,
		{
			title: kitText("auth.signIn"),
			submit: withPassword ? kitText("auth.signIn") : kitText("auth.emailLink"),
		},
		[
			emailField(id, o, input),
			withPassword &&
				field(
					`${id}-password`,
					kitText("auth.password"),
					passwordNode({ name: "password", id: `${id}-password`, required: true }),
					o.forgotHref !== undefined &&
						el("a", { class: "ui-auth-link", href: o.forgotHref }, kitText("auth.forgotPassword")),
				),
			withPassword &&
				o.remember !== false &&
				check(
					checkboxNode({ name: "remember", id: `${id}-remember`, value: "1" }),
					kitText("auth.rememberMe"),
				),
		],
		o.sent === undefined || o.sent === false
			? undefined
			: o.sent === true
				? kitText("auth.linkSent")
				: o.sent,
	);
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
