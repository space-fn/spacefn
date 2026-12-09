import { Effect, Schema } from "effect";
import { Html as EffectHtml, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { login } from "../../src/kit/builders.ts";

const render = async (view: (h: EffectHtml.H<string>) => unknown) => {
	const C = EffectHtml.component({ name: "Case", model: Schema.Null, message: Schema.String }).make(
		{ init: () => null, update: {}, view: (h) => view(h) as never },
	);
	return (await Effect.runPromise(HtmlServer.renderToHtml(C, {}))).html.replace(
		/<!--[^>]*-->/g,
		"",
	);
};

describe("Ui.login on a Page", () => {
	it("draws the Model's email in its own input", async () => {
		const out = await render((h) =>
			login(h, {
				password: false,
				value: "a@b.c",
				onEmail: (email) => `email:${email}`,
				onSubmit: ({ email }) => `send:${email}`,
				sending: true,
			}),
		);
		expect(out).toMatch(/<input[^>]*id="login-email"[^>]*>/);
		expect(out).toContain('value="a@b.c"');
		expect(out).not.toContain('name="password"');
		expect(out).toMatch(/<button[^>]* disabled/);
	});
});
