import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import entry from "../../app/entry.ts";

const env = { APP_URL: "http://app.test", ADMIN_TOKEN: "admin-test" };

const form = (token: string) =>
	({
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", origin: "http://app.test" },
		body: new URLSearchParams({ token }).toString(),
		redirect: "manual",
	}) satisfies RequestInit;

describe("the admin pages", () => {
	it.effect("send staff without the token to /admin/login", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env });
			const response = yield* app.fetch("/admin", { redirect: "manual" });
			expect(response.headers.get("location")).toBe("/admin/login");
			const refused = yield* app.fetch("/admin/login", form("wrong"));
			expect(refused.status).toBe(401);
		}),
	);

	it.effect("list the workspaces once the token is given", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env });
			const signedIn = yield* app.fetch("/admin/login", form("admin-test"));
			expect(signedIn.headers.get("location")).toBe("/admin");
			const page = yield* app.fetch("/admin");
			expect(yield* Effect.promise(() => page.text())).toContain("Workspaces · Mini SaaS admin");
		}),
	);
});
