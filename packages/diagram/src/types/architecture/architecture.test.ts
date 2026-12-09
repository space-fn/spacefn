import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { architecture } from "./index.ts";

const parse = (source: string) => parseWith(architecture, source);

describe("architecture", () => {
	it("reads groups, services and junctions with their icons and parents", () => {
		const m = parse(`architecture-beta
			title Cloud
			group api(cloud)[API]
			service db(database)[Database] in api
			service web[Web]
			junction j in api`);
		expect(m.title).toBe("Cloud");
		expect(m.groups.map((g) => [g.id, g.label, g.icon])).toEqual([["api", "API", "cloud"]]);
		expect(m.nodes.map((n) => [n.id, n.kind, n.label, n.icon, n.parent])).toEqual([
			["db", "service", "Database", "database", "api"],
			["web", "service", "Web", undefined, undefined],
			["j", "junction", "", undefined, "api"],
		]);
	});

	it("reads edge sides, arrows and group ends", () => {
		const m = parse(`architecture-beta
			group g[G]
			service a(server)[A] in g
			service b(disk)[B]
			a:R -- L:b
			a{group}:B <--> T:b
			b:L <-- R:a`);
		expect(
			m.edges.map((e) => [
				e.from.id,
				e.from.side,
				e.from.group,
				e.from.arrow,
				e.to.side,
				e.to.arrow,
			]),
		).toEqual([
			["a", "R", false, false, "L", false],
			["a", "B", true, true, "T", true],
			["b", "L", false, true, "R", false],
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(architecture, "architecture-beta\nservice a(server)[A]\na:R -- L:nope")).toEqual(
			{
				line: 3,
				column: 10,
				message: 'No service or junction with id "nope"',
			},
		);
		expect(errorOf(architecture, "architecture-beta\nservice a(rocket)[A]").message).toBe(
			'Unknown icon "rocket"; expected one of cloud, database, disk, internet, server',
		);
		expect(errorOf(architecture, "architecture-beta\nservice a[A] in nowhere").message).toBe(
			'No group with id "nowhere"',
		);
		expect(
			errorOf(architecture, "architecture-beta\nservice a[A]\nservice b[B]\na{group}:R -- L:b")
				.message,
		).toBe('"a" is not in a group, so it can\'t use {group}');
		expect(errorOf(architecture, "architecture-beta\nservice a[A]\nservice a[B]").message).toBe(
			'"a" is already declared',
		);
		expect(errorOf(architecture, "architecture").line).toBe(1);
	});

	it("places nodes by the sides their edges name", () => {
		const svg = draw(`architecture-beta
			service a(server)[A]
			service b(server)[B]
			service c(server)[C]
			a:R --> L:b
			a:B --> T:c`);
		const tiles = [...svg.matchAll(/class="diagram-arch-tile" x="([\d.-]+)" y="([\d.-]+)"/g)].map(
			(m) => [Number(m[1]), Number(m[2])],
		);
		const [a, b, c] = tiles as Array<[number, number]>;
		expect(b![0]).toBeGreaterThan(a![0]);
		expect(b![1]).toBe(a![1]);
		expect(c![0]).toBe(a![0]);
		expect(c![1]).toBeGreaterThan(a![1]);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw(`architecture-beta
			group g(cloud)[G]
			service a(internet)[A] in g
			service b(database)[B]
			a{group}:R --> L:b`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-architecture"/);
		expect(svg).toContain("diagram-arch-group-box");
		expect(svg).toContain("marker-end");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
