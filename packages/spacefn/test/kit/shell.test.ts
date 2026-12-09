import { it as effectIt } from "@effect/vitest";
import { Effect, Fiber, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Html as EffectHtml, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { Shell, type ShellLink } from "../../src/kit/blocks/shell.ts";
import { Command } from "../../src/ui/define.ts";

const nav: ReadonlyArray<ShellLink> = [
	{ label: "Orders", href: "/orders", icon: "package", group: "Shop" },
	{ label: "Products", href: "/products", group: "Shop", keywords: ["catalogue"] },
	{ label: "Settings", href: "/settings" },
];

const render = async (view: (h: EffectHtml.H<string>) => unknown) => {
	const C = EffectHtml.component({ name: "Case", model: Schema.Null, message: Schema.String }).make(
		{ init: () => null, update: {}, view: (h) => view(h) as never },
	);
	return (await Effect.runPromise(HtmlServer.renderToHtml(C, {}))).html;
};

describe("Ui.Shell.view", () => {
	it("frames the Page's content with the sidebar, top bar and toasts", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Mini Shopify",
				nav,
				current: "/orders",
				breadcrumbs: [{ label: "Shop", href: "/" }, { label: "Orders" }],
				user: { name: "Ada Lovelace", email: "ada@example.com" },
				account: [{ value: "sign-out", label: "Sign out" }],
				onAccount: (value) => value,
				state: Shell.init,
				onChange: () => "changed",
				toasts: [{ id: "1", title: "Saved", variant: "success" }],
				onDismiss: (id) => id,
			}).children(h.h1.children("Orders")),
		);
		expect(out).toMatch(/<main[^>]*class="ui-shell-main"[^>]*>\s*<h1>Orders<\/h1>/);
		expect(out).toContain('href="/orders" aria-current="page"');
		expect(out).toContain('aria-label="Shop"');
		expect(out).toContain("Ada Lovelace");
		expect(out).toContain("AL");
		expect(out).toContain('class="ui-breadcrumb"');
		expect(out).toContain('aria-keyshortcuts="Meta+K Control+K"');
		expect(out).toContain("Account: Ada Lovelace");
		expect(out).toContain('class="ui-toast" role="status" data-variant="success"');
		expect(out).toContain("Saved");
	});

	it("lists the Pages the palette's search finds, the active one selected", async () => {
		expect(Shell.matches(nav, "cata").map((link) => link.href)).toEqual(["/products"]);
		expect(Shell.matches(nav, "shop").map((link) => link.href)).toEqual(["/orders", "/products"]);
		const out = await render((h) =>
			Shell.view(h, {
				app: "Mini Shopify",
				nav,
				state: { ...Shell.init, palette: true, query: "s", active: 1 },
				onChange: () => "changed",
			}),
		);
		expect(out).toContain('role="combobox"');
		expect(out).toMatch(/<form[^>]*action="\/products"/);
		expect(out).toMatch(
			/href="\/products" aria-selected="true"|aria-selected="true"[^>]*href="\/products"/,
		);
	});

	it("lists the App's own results under the Pages, the keys ranging over both", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Mini Shopify",
				nav,
				state: { ...Shell.init, palette: true, query: "settings", active: 1 },
				onChange: () => "changed",
				results: [{ label: "Settings for tax", href: "/docs/tax", hint: "Doc" }],
			}),
		);
		expect(out).toContain('role="group" aria-label="Results"');
		expect(out).toMatch(/<form[^>]*action="\/docs\/tax"/);
		expect(out).toMatch(/aria-selected="true"[^>]*>[^]*?Settings for tax/);
		expect(out).toContain('<span class="ui-command-hint">Doc</span>');
		expect(out).not.toContain("No pages found.");
	});

	it("says the App's search is running in place of none found", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Mini Shopify",
				nav,
				state: { ...Shell.init, palette: true, query: "zzz" },
				onChange: () => "changed",
				loading: true,
			}),
		);
		expect(out).toContain('class="ui-command-loading" role="status"');
		expect(out).not.toContain("No pages found.");
	});

	it("lists a Page linked from two groups once in each", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Mini SaaS",
				nav: [
					{ label: "Issues", href: "/w/acme" },
					{ label: "Acme", href: "/w/acme", group: "Workspaces" },
				],
				state: { ...Shell.init, palette: true },
				onChange: () => "changed",
			}),
		);
		expect(out.match(/class="ui-command-item"/g)).toHaveLength(2);
	});

	effectIt.effect("closes each toast after its duration with Shell.expire", () =>
		Effect.gen(function* () {
			const [first, second, ...rest] = Shell.expire(
				[
					{ id: "a", title: "Saved" },
					{ id: "b", title: "Slow", duration: 10_000 },
					{ id: "c", title: "Kept", duration: 0 },
				],
				(id) => `dismiss ${id}`,
			);
			expect(rest).toEqual([]);
			const fiber = yield* Effect.forkChild(
				Effect.all([Stream.runCollect(first!.stream), Stream.runCollect(second!.stream)], {
					concurrency: "unbounded",
				}),
			);
			yield* TestClock.adjust("5 seconds");
			expect(fiber.pollUnsafe()).toBeUndefined();
			yield* TestClock.adjust("5 seconds");
			expect(yield* Fiber.join(fiber)).toEqual([["dismiss a"], ["dismiss b"]]);
		}),
	);
});

describe("the Kit's Command names", () => {
	it("are reserved: an App's Command.make with one is a type error and throws", () => {
		// @ts-expect-error ApplyScheme is the Kit's
		expect(() => Command.make("ApplyScheme", { access: "anyone" })).toThrow(/the Kit's/);
		expect(() => Command.make("ApplyTheme", { access: "anyone" })).not.toThrow();
	});
});
