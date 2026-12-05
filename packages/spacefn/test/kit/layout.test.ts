import { describe, expect, it } from "vitest";

import {
	cluster,
	pageHeader,
	pageTabs,
	splitView,
	stack,
	stepper,
	switcher,
	tabs,
	toolbar,
} from "../../src/kit/html.ts";

describe("a page header", () => {
	it("draws its title as the page's heading, with breadcrumbs above and actions beside", () => {
		const out = pageHeader({
			title: "Orders",
			description: "Every order",
			breadcrumbs: "Home",
			actions: "New",
		}).toString();
		expect(out).toContain('<h1 class="ui-page-header-title">Orders</h1>');
		expect(out.indexOf("ui-page-header-breadcrumbs")).toBeLessThan(out.indexOf("<h1"));
		expect(out).toContain('<div class="ui-page-header-actions">New</div>');
	});

	it("leaves out the parts it isn't given", () => {
		const out = pageHeader({ title: "Orders" }).toString();
		expect(out).not.toContain("breadcrumbs");
		expect(out).not.toContain("description");
		expect(out).not.toContain("actions");
	});
});

describe("a toolbar", () => {
	it("puts its filters before its actions, in a labelled group", () => {
		const out = toolbar({ label: "Filter", filters: "F", actions: "A" }).toString();
		expect(out).toContain('role="group" aria-label="Filter"');
		expect(out.indexOf("ui-toolbar-filters")).toBeLessThan(out.indexOf("ui-toolbar-actions"));
	});
});

describe("a stepper", () => {
	const steps = [{ title: "Cart" }, { title: "Ship" }, { title: "Pay" }];

	it("marks the steps before the current one done and those after upcoming", () => {
		const out = stepper({ steps, current: 1 }).toString();
		expect([...out.matchAll(/data-state="(\w+)"/g)].map((m) => m[1])).toEqual([
			"done",
			"current",
			"upcoming",
		]);
		expect(out).toContain('aria-current="step"');
		expect(out).toContain('href="/__space/icons.svg#check"');
	});

	it("lets a step set its own state, and turns on its side", () => {
		const out = stepper({
			steps: [{ title: "A" }, { title: "B", state: "upcoming" }, { title: "C" }],
			current: 2,
			orientation: "vertical",
		}).toString();
		expect(out).toContain('data-orientation="vertical"');
		expect([...out.matchAll(/data-state="(\w+)"/g)].map((m) => m[1])).toEqual([
			"done",
			"upcoming",
			"current",
		]);
	});
});

describe("a switcher", () => {
	const items = [
		{ value: "acme", label: "Acme", description: "Pro" },
		{ value: "beta", label: "Beta", mark: "BT" },
	];

	it("shows the picked item on its trigger and checks it in its menu", () => {
		const out = switcher({ id: "ws", items, value: "beta", name: "workspace" }).toString();
		expect(out).toContain(
			'<input class="ui-switcher-input" type="hidden" name="workspace" value="beta">',
		);
		expect(out).toContain('popovertarget="ws-menu"');
		expect(out).toContain('<span class="ui-switcher-label">Beta</span>');
		expect(out).toMatch(/aria-checked="true" data-value="beta"/);
		expect(out).toMatch(/aria-checked="false" data-value="acme"/);
	});

	it("picks the first item when no value is given, marked with its initial", () => {
		const out = switcher({ id: "ws", items }).toString();
		expect(out).toContain('value="acme"');
		expect(out).toContain('<span class="ui-switcher-mark" aria-hidden="true">A</span>');
		expect(out).not.toContain("<select");
	});
});

describe("a split view", () => {
	it("shares the room by its size and tells screen readers where the line is", () => {
		const out = splitView({ start: "L", end: "R", size: 30, label: "Resize list" }).toString();
		expect(out).toContain('style="flex-grow: 30"');
		expect(out).toContain('style="flex-grow: 70"');
		expect(out).toContain('aria-valuenow="30"');
		expect(out).toContain('aria-label="Resize list"');
		expect(out).toContain('aria-orientation="vertical"');
	});

	it("keeps its size between 0 and 100", () => {
		expect(splitView({ start: "", end: "", size: 140 }).toString()).toContain(
			'aria-valuenow="100"',
		);
	});
});

describe("stack and cluster", () => {
	it("take their gap in spacing steps", () => {
		expect(stack({ gap: 2 }).toString()).toContain('style="--ui-gap: 2"');
		expect(cluster({ justify: "between" }).toString()).toContain('data-justify="between"');
		expect(cluster().toString()).toBe('<div class="ui-cluster"></div>');
	});
});

describe("tabs with counts", () => {
	it("draw a count after the label", () => {
		const out = tabs({
			id: "t",
			items: [
				{ value: "open", label: "Open", count: 1200 },
				{ value: "done", label: "Done" },
			],
		}).toString();
		expect(out).toContain('Open<span class="ui-tabs-count">1,200</span>');
		expect(out.match(/ui-tabs-count/g)).toHaveLength(1);
		expect(pageTabs({ items: [{ href: "/", label: "All", count: "9+" }] }).toString()).toContain(
			'<span class="ui-tabs-count">9+</span>',
		);
	});
});
