import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Mail } from "spacefn";
import { testApp } from "spacefn/testing";

import { Shops } from "#infra/app.ts";

import { ShopOpenedMail } from "./mail.ts";

it.effect("tells the admin where the new shop is", () =>
	Effect.gen(function* () {
		const app = yield* testApp(Shops, {
			env: { AUTH_SECRET: "a-test-secret-that-is-long-enough!", APP_URL: "http://app.test" },
		});
		yield* app.run(
			Mail.send(new ShopOpenedMail({ name: "Acme", slug: "acme" }), { to: "admin@example.com" }),
		);
		const sent = app.mail.sent(ShopOpenedMail);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({ to: ["admin@example.com"], subject: "New shop: Acme" });
		expect(sent[0]!.html).toContain("<h1>Acme is open</h1>");
	}),
);
