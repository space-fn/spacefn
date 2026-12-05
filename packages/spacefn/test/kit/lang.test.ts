import { afterEach, describe, expect, it } from "vitest";

import { banner, errorPage, notifications, relativeTime, stat } from "../../src/kit/html.ts";
import { clearActiveLang, setActiveLang } from "../../src/lang/active.ts";

afterEach(clearActiveLang);

describe("the Kit's words", () => {
	it("are English outside a translated Page", () => {
		expect(banner({ dismissible: true }, "Hi").toString()).toContain('aria-label="Dismiss"');
		expect(errorPage({ status: 404 }).toString()).toContain("Page not found");
	});

	it("come from the Page's kit Namespace, English where it has none", () => {
		setActiveLang({
			locale: "fr",
			messages: {
				"kit.banner.dismiss": "Fermer",
				"kit.error.notFound.title": "Page introuvable",
				"kit.notifications.unread": "{label} : {count} non lues",
			},
		});
		expect(banner({ dismissible: true }, "Salut").toString()).toContain('aria-label="Fermer"');
		const notFound = errorPage({ status: 404 }).toString();
		expect(notFound).toContain("Page introuvable");
		expect(notFound).toContain("doesn&#39;t exist or has moved");
		const bell = notifications({ id: "n", items: [{ id: "a", title: "Payé", at: 0 }], now: 0 });
		expect(bell.toString()).toContain('aria-label="Notifications : 1 non lues"');
	});

	it("write dates and numbers the Page's Locale's way", () => {
		const now = Date.parse("2026-12-05T12:00:00Z");
		setActiveLang({ locale: "fr", messages: {} });
		expect(relativeTime({ date: now - 3_600_000, now }).toString()).toContain("il y a 1 heure");
		expect(stat({ label: "Ventes", value: "12", change: 1.5 }).toString()).toContain("+1,5%");
		clearActiveLang();
		expect(relativeTime({ date: now - 3_600_000, now }).toString()).toContain("1 hour ago");
	});
});
