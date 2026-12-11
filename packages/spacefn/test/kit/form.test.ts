import { Effect, Schema } from "effect";
import { Html as EffectHtml, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { form } from "../../src/kit/blocks/form.ts";
import { Command } from "../../src/ui/define.ts";
import { Form } from "../../src/ui/form.ts";

const Invite = Command.make("Invite", {
	payload: {
		fullName: Schema.String.annotate({ description: "As on their ID" }),
		email: Schema.String,
		seats: Schema.NumberFromString,
		role: Schema.Literals(["admin", "member"]),
		notify: Schema.Boolean,
		note: Schema.optionalKey(Schema.String),
	},
	access: "anyone",
});

const InviteForm = Form.make(Invite);

const render = async (view: (h: EffectHtml.H<string>) => unknown) => {
	const C = EffectHtml.component({ name: "Case", model: Schema.Null, message: Schema.String }).make(
		{
			init: () => null,
			update: {},
			view: (h) => view(h) as never,
		},
	);
	return (await Effect.runPromise(HtmlServer.renderToHtml(C, {}))).html;
};

describe("Ui.form", () => {
	const state = InviteForm.blur(
		InviteForm.init({
			fullName: "",
			email: "ada@example.com",
			seats: "2",
			role: "member",
			notify: true,
			note: "",
		}),
		"fullName",
	);

	it("draws a control per payload field from its schema", async () => {
		const out = await render((h) =>
			form(h, InviteForm, {
				state,
				onChange: (field) => `changed ${field}`,
				onBlur: (field) => `left ${field}`,
				onSubmit: "submitted",
				submit: "Invite",
				fields: { note: { rows: 3 } },
			}),
		);
		expect(out).toContain(">Full name</label>");
		expect(out).toContain("As on their ID");
		expect(out).toMatch(/<input[^>]*type="email"/);
		expect(out).toMatch(/<select[^>]*name="role"/);
		expect(out).toContain(">Member</option>");
		expect(out).toMatch(/<input[^>]*type="checkbox"/);
		expect(out).toMatch(/<textarea[^>]*name="note"/);
		expect(out).toContain(">Invite</button>");
	});

	it("shows a field's error, and a 422's, linked to its control", async () => {
		const rejected = InviteForm.reject(state, { email: ["Already invited"] });
		const out = await render((h) =>
			form(h, InviteForm, {
				state: rejected,
				onChange: () => "x",
				onBlur: () => "x",
				onSubmit: "x",
				error: "Something went wrong",
				fields: { notify: false },
			}),
		);
		expect(out).toContain("Required");
		expect(out).toContain("Already invited");
		expect(out).toContain('aria-invalid="true"');
		expect(out).toMatch(/aria-describedby="[^"]*-error"/);
		expect(out).toContain('role="alert"');
		expect(out).not.toContain('name="notify"');
	});

	it("draws the Kit's own date field and time picker, never the browser's", async () => {
		const out = await render((h) =>
			form(h, InviteForm, {
				state,
				onChange: () => "x",
				onBlur: () => "x",
				onSubmit: "x",
				fields: { fullName: { type: "date" }, email: { type: "time" } },
			}),
		);
		expect(out).not.toMatch(/type="(date|time|datetime-local)"/);
		expect(out).toMatch(/<input[^>]*type="hidden"[^>]*name="fullName"/);
		expect(out).toMatch(/<input[^>]*type="hidden"[^>]*name="email"/);
		expect(out).toContain("ui-date-field");
	});
});
