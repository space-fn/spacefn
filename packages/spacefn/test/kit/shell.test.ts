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

	it("draws a rail of the App's sections before the sidebar, marking the current one", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Acme",
				rail: [
					{ label: "Mail", href: "/mail", icon: "mail" },
					{ label: "Calendar", href: "/calendar", icon: "calendar" },
				],
				nav: [{ label: "Inbox", href: "/mail/inbox" }],
				current: "/mail/inbox",
				state: { ...Shell.init, palette: true },
				onChange: () => "changed",
			}),
		);
		expect(out.indexOf('class="ui-rail"')).toBeGreaterThan(-1);
		expect(out.indexOf('class="ui-rail"')).toBeLessThan(out.indexOf('class="ui-sidebar"'));
		expect(out).toMatch(/class="ui-rail-item" href="\/mail" aria-current="page"/);
		expect(out).toMatch(/class="ui-rail-item" href="\/calendar">/);
		expect(out).toContain('href="/mail/inbox" aria-current="page"');
		expect(out).toContain("ui-sidebar-trigger");
		// The palette finds the sections too, before the sidebar's links.
		const options = [...out.matchAll(/role="option" href="([^"]+)"/g)].map((m) => m[1]);
		expect(options).toEqual(["/mail", "/calendar", "/mail/inbox"]);
	});

	it("draws a rail alone, with no sidebar or its trigger, when it has no links", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Acme",
				rail: [{ label: "Mail", href: "/mail", icon: "mail" }],
				current: "/mail",
				state: Shell.init,
				onChange: () => "changed",
			}),
		);
		expect(out).toContain('class="ui-rail"');
		expect(out).not.toContain('class="ui-sidebar"');
		expect(out).not.toContain("ui-sidebar-trigger");
	});

	it("marks only the rail section with the longest href or `match` prefix", async () => {
		const rail = [
			{ label: "Pages", href: "/w/acme", icon: "file-text" },
			{ label: "Issues", href: "/w/acme/projects", icon: "circle-dot", match: ["/w/acme/issues"] },
			{ label: "Mail", href: "/w/acme/mail", icon: "inbox" },
		] as const;
		const marked = async (current: string, links: typeof rail | ReadonlyArray<object> = rail) => {
			const out = await render((h) =>
				Shell.view(h, {
					app: "Acme",
					rail: links as never,
					current,
					state: Shell.init,
					onChange: () => "changed",
				}),
			);
			return [...out.matchAll(/href="([^"]+)"[^>]*aria-current="page"/g)].map((m) => m[1]);
		};
		expect(await marked("/w/acme/mail")).toEqual(["/w/acme/mail"]);
		expect(await marked("/w/acme/issues/OUT-12")).toEqual(["/w/acme/projects"]);
		expect(await marked("/w/acme/doc-1")).toEqual(["/w/acme"]);
		expect(
			await marked("/w/acme/mail", [rail[0], rail[1], { ...rail[2], current: false }]),
		).toEqual(["/w/acme"]);
		expect(await marked("/elsewhere", [{ ...rail[0], current: true }, rail[1], rail[2]])).toEqual([
			"/w/acme",
		]);
	});

	it("puts the App's own actions in the top bar, before the theme toggle", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Acme",
				nav,
				actions: h.button.class("bell").children("Bell"),
				state: Shell.init,
				onChange: () => "changed",
			}),
		);
		expect(out).toMatch(/class="ui-shell-actions"[\s\S]*class="bell"[\s\S]*ui-theme-toggle/);
	});

	it("puts the account menu at the rail's foot as the user's avatar", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Acme",
				rail: [{ label: "Mail", href: "/mail", icon: "mail" }],
				nav,
				user: { name: "Ada Lovelace", email: "ada@example.com" },
				account: [{ value: "sign-out", label: "Sign out" }],
				onAccount: (value) => value,
				accountAt: "rail",
				railFooter: h.a.class("help").attrs({ href: "/help" }).children("Help"),
				state: { ...Shell.init, menu: true },
				onChange: () => "changed",
			}),
		);
		const top = out.slice(out.indexOf('class="ui-shell-top"'));
		const foot = out.slice(
			out.indexOf('class="ui-rail-footer"'),
			out.indexOf('class="ui-shell-body"'),
		);
		expect(foot).toMatch(/class="help"[\s\S]*aria-label="Account: Ada Lovelace"[\s\S]*ui-avatar/);
		expect(foot).toMatch(/ui-menu-label[\s\S]*Ada Lovelace[\s\S]*ada@example.com[\s\S]*Sign out/);
		expect(top).not.toContain("Account: Ada Lovelace");
		// The sidebar is there, but the user shows once (#36).
		expect(out).toContain("ui-sidebar");
		expect(out).not.toContain("ui-sidebar-footer");
		expect(out.match(/ada@example\.com/g)).toHaveLength(1);
	});

	it("puts the App's mark and its own header at the top of the sidebar", async () => {
		const out = await render((h) =>
			Shell.view(h, {
				app: "Acme",
				logo: "/logo.svg",
				header: h.div.class("workspaces").children("Switch"),
				nav,
				state: Shell.init,
				onChange: () => "changed",
			}),
		);
		expect(out).toMatch(
			/class="ui-shell-brand" href="\/">\s*<img class="ui-shell-logo" src="\/logo.svg" alt(="")?>\s*<span>Acme<\/span>/,
		);
		expect(out).toMatch(/<\/a>\s*<div class="workspaces">Switch<\/div>/);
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

	it("nests a link's pages, open around the current Page and as toggled", async () => {
		const tree: ReadonlyArray<ShellLink> = [
			{
				label: "Docs",
				href: "/docs",
				group: "Wiki",
				children: [
					{
						label: "Guide",
						href: "/docs/guide",
						children: [{ label: "Setup", href: "/docs/setup" }],
					},
				],
			},
			{ label: "Notes", href: "/notes", children: [{ label: "Ideas", href: "/notes/ideas" }] },
		];
		expect(Shell.matches(tree, "setup")).toEqual([
			{ label: "Setup", href: "/docs/setup", group: "Wiki" },
		]);
		const out = await render((h) =>
			Shell.view(h, {
				app: "Wiki",
				nav: tree,
				current: "/docs/setup",
				state: { ...Shell.init, toggled: ["/notes"] },
				onChange: () => "changed",
				sidebar: h.p.class("extra").children("More"),
			}),
		);
		expect(out).toContain('href="/docs/setup" aria-current="page"');
		expect(out.match(/class="ui-sidebar-chevron"[^>]*aria-expanded="true"/g)).toHaveLength(3);
		expect(out).not.toMatch(/class="ui-sidebar-menu ui-sidebar-submenu"[^>]*hidden/);
		expect(out).toContain('aria-label="Pages under Notes"');
		expect(out).toContain('<p class="extra">More</p>');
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
