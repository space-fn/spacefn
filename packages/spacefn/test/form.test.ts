import { describe, expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { Command } from "../src/ui/define.ts";
import { Form } from "../src/ui/form.ts";

const Email = Schema.String.check(
	Schema.isPattern(/^[^@\s]+@[^@\s]+$/, { message: "Not an email" }),
);

const SignUp = Command.make("SignUp", {
	payload: {
		name: Schema.NonEmptyString,
		email: Email,
		nickname: Schema.optionalKey(Schema.String),
	},
	access: "anyone",
	precheck: true,
});

const SignUpForm = Form.make(SignUp, { precheck: ["email"] });

describe("Form.of", () => {
	const filled = (values: Partial<Record<"name" | "email", string>>) => {
		let form = SignUpForm.init({ name: "", email: "", nickname: "", ...values });
		for (const name of ["name", "email"] as const) form = SignUpForm.blur(form, name);
		return form;
	};

	it("checks each field on blur with its schema, and requires all but the optional", () => {
		const form = filled({ email: "nope" });
		const { fields, value } = SignUpForm.check(form);
		expect(fields.name).toMatchObject({ _tag: "Invalid", errors: ["Required"] });
		expect(fields.email).toMatchObject({ _tag: "Invalid", errors: ["Not an email"] });
		expect(fields.nickname._tag).toBe("NotValidated");
		expect(Option.isNone(value)).toBe(true);
		// Not left yet, so nothing shows.
		expect(
			SignUpForm.check(SignUpForm.init({ name: "", email: "nope", nickname: "" })).fields.email
				._tag,
		).toBe("NotValidated");
	});

	it("asks the precheck once its fields pass, and shows the server's answer", () => {
		expect(SignUpForm.precheckArgs(filled({ email: "nope" }))).toBeUndefined();
		const form = filled({ name: "Ada", email: "ada@example.com" });
		expect(SignUpForm.precheckArgs(form)).toEqual({ email: "ada@example.com" });
		expect(SignUpForm.check(form, AsyncResult.initial(true)).fields.email._tag).toBe("Validating");
		const taken = SignUpForm.check(form, AsyncResult.success({ email: ["Taken"] }));
		expect(taken.fields.email).toMatchObject({ _tag: "Invalid", errors: ["Taken"] });
		const free = SignUpForm.check(form, AsyncResult.success({ email: [] }));
		expect(Option.getOrUndefined(free.value)).toMatchObject({
			name: "Ada",
			email: "ada@example.com",
		});
	});

	it("encodes a form not filled in yet, so the page that holds it hydrates", () => {
		const encode = Schema.encodeUnknownSync(Schema.toCodecJson(SignUpForm.State));
		const form = SignUpForm.init({ name: "", email: "", nickname: "" });
		expect(encode(form)).toMatchObject({ values: { name: "", email: "" } });
	});
});
