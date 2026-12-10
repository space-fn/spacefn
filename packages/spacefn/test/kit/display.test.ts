import { describe, expect, it } from "vitest";

import { relativeLabel } from "../../src/kit/components/relative-time/relative.ts";
import { sparkPoints } from "../../src/kit/components/stat/sparkline.ts";
import {
	avatarGroup,
	copyButton,
	descriptionList,
	item,
	meter,
	relativeTime,
	stat,
	timeline,
} from "../../src/kit/html.ts";

const NOW = Date.parse("2026-12-05T12:00:00Z");

describe("a stat card", () => {
	it("shows a rise as good and a fall as bad", () => {
		const up = stat({ label: "Revenue", value: "$1", change: 12.5 }).toString();
		expect(up).toContain('data-direction="up" data-tone="good"');
		expect(up).toContain("+12.5%");
		const down = stat({ label: "Revenue", value: "$1", change: -3 }).toString();
		expect(down).toContain('data-tone="bad"');
		expect(down).toContain("−3%");
	});

	it("shows a fall as good when it's inverted, as for churn", () => {
		const out = stat({ label: "Churn", value: "2%", change: -0.4, invert: true }).toString();
		expect(out).toContain('data-direction="down" data-tone="good"');
	});

	it("draws a sparkline only for two points or more", () => {
		expect(stat({ label: "A", value: "1", trend: [4] }).toString()).not.toContain("ui-sparkline");
		expect(stat({ label: "A", value: "1", trend: [4, 6] }).toString()).toContain("ui-sparkline");
	});
});

describe("a sparkline", () => {
	it("scales its points into the box, lowest at the bottom", () => {
		expect(sparkPoints([0, 5, 10])).toEqual([
			[0, 30],
			[50, 16],
			[100, 2],
		]);
	});

	it("draws a flat line through the middle of its range", () => {
		expect(sparkPoints([3, 3]).map(([, y]) => y)).toEqual([30, 30]);
	});
});

describe("a meter", () => {
	it("fills to the value's share of its range", () => {
		const out = meter({ value: 12, max: 16, label: "Storage", id: "disk" }).toString();
		expect(out).toContain('role="meter"');
		expect(out).toContain('aria-valuenow="12"');
		expect(out).toContain('aria-labelledby="disk-label"');
		expect(out).toContain("inline-size:75%");
		expect(out).toContain(">75%<");
	});

	it("turns amber past warn and red past danger", () => {
		const level = (value: number) =>
			/data-level="(\w+)"/.exec(meter({ value, warn: 70, danger: 90 }).toString())?.[1];
		expect([level(10), level(70), level(95)]).toEqual(["ok", "warn", "danger"]);
	});

	it("keeps the value inside its range", () => {
		expect(meter({ value: 140 }).toString()).toContain('aria-valuenow="100"');
	});
});

describe("relative time", () => {
	it("says how long ago in the largest whole unit", () => {
		expect(relativeLabel(NOW - 30_000, NOW)).toBe("now");
		expect(relativeLabel(NOW - 5 * 60_000, NOW)).toBe("5 minutes ago");
		expect(relativeLabel(NOW - 3 * 3_600_000, NOW)).toBe("3 hours ago");
		expect(relativeLabel(NOW - 86_400_000, NOW)).toBe("yesterday");
		expect(relativeLabel(NOW + 2 * 86_400_000, NOW)).toBe("in 2 days");
	});

	it("speaks the locale given", () => {
		expect(relativeLabel(NOW - 3 * 3_600_000, NOW, "de")).toBe("vor 3 Stunden");
	});

	it("keeps the moment and the full date on the element", () => {
		const out = relativeTime({ date: "2026-12-05T09:00:00Z", now: NOW }).toString();
		expect(out).toContain('datetime="2026-12-05T09:00:00.000Z"');
		expect(out).toContain(">3 hours ago</time>");
		expect(out).toMatch(/title="Dec 5, 2026, \d+:00/);
	});
});

describe("a timeline", () => {
	it("draws each event with its marker, in order", () => {
		const out = timeline({
			now: NOW,
			items: [
				{ title: "Placed", time: "Mar 3", tone: "success", icon: "check" },
				{ title: "Shipped", at: NOW - 3_600_000 },
			],
		}).toString();
		expect(out.indexOf("Placed")).toBeLessThan(out.indexOf("Shipped"));
		expect(out).toContain('data-tone="success"');
		expect(out).toContain("1 hour ago");
		expect(out).toContain("Mar 3");
	});
});

describe("an avatar group", () => {
	it("counts the ones past max, and names them on hover", () => {
		const out = avatarGroup({
			max: 2,
			items: [{ fallback: "A" }, { fallback: "B" }, { alt: "Cy" }, { fallback: "D" }],
		}).toString();
		expect(out.match(/class="ui-avatar"/g)).toHaveLength(2);
		expect(out).toContain(">+2<");
		expect(out).toContain('title="Cy, D"');
	});
});

describe("a copy button", () => {
	it("carries its text and both icons", () => {
		const out = copyButton({ value: "sk_123" }).toString();
		expect(out).toContain('data-copy="sk_123"');
		expect(out).toContain('aria-label="Copy"');
		expect(out).toContain("#copy");
		expect(out).toContain("#check");
	});
});

describe("a description list", () => {
	it("pairs each term with its detail", () => {
		expect(descriptionList({ items: [{ term: "Status", detail: "Paid" }] }).toString()).toContain(
			"<dt>Status</dt><dd>Paid</dd>",
		);
	});
});

describe("an item", () => {
	it("is a row, or with href a link the whole row opens", () => {
		expect(item({ variant: "outline" }).toString()).toMatch(/^<div class="ui-item"/);
		expect(item({ href: "/mail/1" }).toString()).toMatch(/^<a class="ui-item" href="\/mail\/1"/);
	});
});
