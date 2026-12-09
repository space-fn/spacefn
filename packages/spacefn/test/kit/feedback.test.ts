import { describe, expect, it } from "vitest";

import { unreadLabel } from "../../src/kit/components/notifications/notifications.ts";
import { banner, errorPage, login, notifications, signup } from "../../src/kit/html.ts";

const NOW = Date.parse("2026-12-05T12:00:00Z");

describe("a banner", () => {
	it("carries its tone's icon and role", () => {
		const out = banner({ tone: "destructive" }, "Payment failed").toString();
		expect(out).toContain('role="alert"');
		expect(out).toContain('data-tone="destructive"');
		expect(out).toContain("#circle-exclamation-point");
		expect(banner({}, "Hi").toString()).toContain('role="status"');
	});

	it("draws a dismiss button only when asked", () => {
		expect(banner({}, "Hi").toString()).not.toContain("ui-banner-dismiss");
		expect(banner({ dismissible: true }, "Hi").toString()).toContain('aria-label="Dismiss"');
	});
});

describe("a notification centre", () => {
	const items = [
		{ id: "a", title: "Paid", at: NOW - 3_600_000 },
		{ id: "b", title: "Shipped", at: NOW - 7_200_000, read: true },
	];

	it("counts the unread on the bell", () => {
		const out = notifications({ id: "n", items, now: NOW }).toString();
		expect(out).toContain('aria-label="Notifications, 1 unread"');
		expect(out).toContain('<span class="ui-notifications-count">1</span>');
		expect(out).toContain('popovertarget="n"');
		expect(out).toContain("1 hour ago");
		expect(out.match(/data-unread(?!=)/g)).toHaveLength(1);
	});

	it("hides the count and turns off mark-all-read when all are read", () => {
		const out = notifications({
			id: "n",
			items: items.map((n) => ({ ...n, read: true })),
			now: NOW,
		}).toString();
		expect(out).toContain('class="ui-notifications-count" hidden');
		expect(out).toMatch(/ui-notifications-read-all"[^>]*disabled/);
	});

	it("says so when there are none", () => {
		expect(notifications({ id: "n", items: [] }).toString()).toContain("all caught up");
	});

	it("caps the count at 99+", () => {
		expect(unreadLabel(5)).toBe("5");
		expect(unreadLabel(120)).toBe("99+");
	});
});

describe("an error page", () => {
	it("uses its status's own words", () => {
		expect(errorPage({ status: 404 }).toString()).toContain("Page not found");
		expect(errorPage({ status: 403 }).toString()).toContain("Access denied");
		expect(errorPage({ status: 503 }).toString()).toContain("Back soon");
		expect(errorPage({ status: 502 }).toString()).toContain("Something went wrong");
	});

	it("takes its own title and actions", () => {
		const out = errorPage({ status: 404, title: "No such order", actions: "Back" }).toString();
		expect(out).toContain("No such order");
		expect(out).toContain('<div class="ui-error-page-actions">Back</div>');
	});
});

describe("the auth blocks", () => {
	it("post a sign-in's usual field names", () => {
		const out = login({ forgotHref: "/forgot" }).toString();
		for (const name of ["email", "password", "remember"]) expect(out).toContain(`name="${name}"`);
		expect(out).toContain('method="post"');
		expect(out).toContain('autocomplete="current-password"');
		expect(out).toContain("ui-password-toggle");
		expect(out).toContain('href="/forgot"');
	});

	it("fill the email back and mark it after a failed try", () => {
		const out = login({ email: "a@b.c", error: "Wrong password" }).toString();
		expect(out).toContain('value="a@b.c"');
		expect(out).toContain('aria-invalid="true"');
		expect(out).toContain("Wrong password");
	});

	it("leave out remember-me when asked", () => {
		expect(login({ remember: false }).toString()).not.toContain('name="remember"');
	});

	it("leaves the password out for a sign-in link", () => {
		const out = login({ password: false, forgotHref: "/forgot" }).toString();
		expect(out).toContain('name="email"');
		expect(out).not.toContain('name="password"');
		expect(out).not.toContain('name="remember"');
		expect(out).not.toContain("/forgot");
		expect(out).toContain("Email me a sign-in link");
	});

	it("shows its sent words in place of the form, and turns the button off while sending", () => {
		const sent = login({ password: false, sent: true }).toString();
		expect(sent).toContain('role="status"');
		expect(sent).toContain("we sent you a link");
		expect(sent).not.toContain('name="email"');
		expect(login({ sent: "Look in a@b.c" }).toString()).toContain("Look in a@b.c");
		expect(login({ sending: true }).toString()).toMatch(/<button[^>]* disabled/);
	});

	it("post a sign-up's usual field names", () => {
		const out = signup({ confirm: true, terms: "I agree" }).toString();
		for (const name of ["name", "email", "password", "password_confirmation", "terms"])
			expect(out).toContain(`name="${name}"`);
		expect(out).toContain('autocomplete="new-password"');
	});

	it("show social buttons above an or line", () => {
		const out = signup({ providers: "GitHub" }).toString();
		expect(out).toContain('<div class="ui-auth-providers">GitHub</div>');
		expect(out).toContain("ui-auth-divider");
	});
});
