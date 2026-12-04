import { Effect } from "effect";
import { Mail } from "spacefn";
import { memoryServices, MailOutbox } from "spacefn/testing";
import { expect, it } from "vitest";

import { ShopOpenedMail } from "./mail.ts";

it("tells the admin where the new shop is", async () => {
	const sent = await Effect.runPromise(
		Effect.gen(function* () {
			yield* Mail.send(new ShopOpenedMail({ to: "admin@example.com", name: "Acme", slug: "acme" }));
			return yield* (yield* MailOutbox).sent;
		}).pipe(Effect.provide(memoryServices)),
	);
	expect(sent).toHaveLength(1);
	expect(sent[0]).toMatchObject({ to: ["admin@example.com"], subject: "New shop: Acme" });
	expect(sent[0]!.html).toContain("<h1>Acme is open</h1>");
});
