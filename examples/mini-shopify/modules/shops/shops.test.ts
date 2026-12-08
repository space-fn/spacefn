import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { Auth, Feature, Password } from "spacefn";
import { testApp } from "spacefn/testing";

import { Shops } from "#infra/app.ts";
import { AddProduct, SellProduct } from "#modules/catalog/api.ts";
import { User } from "#modules/users/models.ts";

import { CreateShop } from "./api.ts";
import { PublicApi } from "./features.ts";
import { ShopOpenedMail } from "./mail.ts";

/** The Shops App in memory, with each shop's database a file in a fresh data folder. */
const shops = Effect.gen(function* () {
	const dir = mkdtempSync(join(tmpdir(), "mini-shopify-"));
	const app = yield* testApp(Shops, {
		env: {
			SPACE_DATA_DIR: dir,
			AUTH_SECRET: "a-test-secret-that-is-long-enough!",
			APP_URL: "http://app.test",
		},
	});
	const page = (path: string) =>
		app.fetch(path).pipe(Effect.flatMap((response) => Effect.promise(() => response.text())));
	return { dir, app, page };
});

describe("shops", () => {
	it.effect("gives each shop its own database", () =>
		Effect.gen(function* () {
			const { dir, app, page } = yield* shops;
			expect(Exit.isSuccess(yield* app.rpc(CreateShop, { slug: "acme", name: "Acme" }))).toBe(true);
			yield* app.rpc(CreateShop, { slug: "globex", name: "Globex" });

			yield* app.rpc(AddProduct, { shop: "acme", name: "Mug", price: 1250, stock: 2 });
			const acme = yield* page("/s/acme");
			expect(acme).toContain("<h1>Acme</h1>");
			expect(acme).toContain('data-align="end">$12.50</td>');
			expect(yield* page("/s/globex")).not.toContain("Mug");
			expect(yield* page("/")).toContain(
				'href="/s/globex"><svg class="ui-icon" aria-hidden="true"><use href="/__space/icons.svg#shopping-bag"></use></svg><span>Globex</span>',
			);
			// Opened, and migrated, by the first call on each shop.
			expect(existsSync(join(dir, "shops", "shop-acme.db"))).toBe(true);
			expect(existsSync(join(dir, "shops", "shop-globex.db"))).toBe(true);
		}),
	);

	it.effect("tells the admin, through the NotifyAdmin Job, when a shop opens", () =>
		Effect.gen(function* () {
			const { app } = yield* shops;
			yield* app.rpc(CreateShop, { slug: "acme", name: "Acme" });
			expect(app.jobs.dispatched().map((job) => job.outcome)).toEqual(["done"]);
			expect(app.mail.sent(ShopOpenedMail)).toMatchObject([
				{ to: ["admin@example.com"], subject: "New shop: Acme" },
			]);
		}),
	);

	it.effect("sells from stock, and refuses a taken address or a shop that isn't there", () =>
		Effect.gen(function* () {
			const { app, page } = yield* shops;
			yield* app.rpc(CreateShop, { slug: "acme", name: "Acme" });
			yield* app.rpc(AddProduct, { shop: "acme", name: "Mug", price: 1200, stock: 1 });
			yield* app.rpc(SellProduct, { shop: "acme", id: 1 });
			yield* app.rpc(SellProduct, { shop: "acme", id: 1 });
			expect(yield* page("/s/acme")).toContain('data-variant="destructive">Sold out</span>');

			const taken = yield* app.rpc(CreateShop, { slug: "acme", name: "Again" });
			expect(Exit.isFailure(taken) && Cause.squash(taken.cause)).toMatchObject({
				_tag: "Conflict",
			});
			expect(Exit.isFailure(yield* app.rpc(CreateShop, { slug: "No!", name: "Bad" }))).toBe(true);
			expect((yield* app.fetch("/s/nope")).status).toBe(404);
		}),
	);

	it.effect("lists the shops as JSON for an API token that may shops:read, with PublicApi on", () =>
		Effect.gen(function* () {
			const { app } = yield* shops;
			yield* app.rpc(CreateShop, { slug: "acme", name: "Acme" });
			const { user, token } = yield* app.run(
				Effect.gen(function* () {
					const user = yield* User.create({
						email: "ada@example.com",
						name: "Ada",
						password: yield* Password.hash("correct horse"),
						email_verified_at: null,
						roles: [],
					});
					return { user, token: yield* Auth.token({ user, abilities: ["shops:read"] }) };
				}),
			);
			const api = (authorization?: string) =>
				app.fetch("/api/shops", authorization ? { headers: { authorization } } : {});
			expect((yield* api()).status).toBe(401);
			// Unverified, so PublicApi is off for Ada until it is turned on for her.
			expect((yield* api(`Bearer ${token}`)).status).toBe(403);
			yield* app.run(Feature.activate(PublicApi, user));
			const response = yield* api(`Bearer ${token}`);
			expect(yield* Effect.promise(() => response.json())).toEqual([
				{ slug: "acme", name: "Acme" },
			]);
		}),
	);
});
