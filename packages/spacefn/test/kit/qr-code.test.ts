import { describe, expect, it } from "vitest";

import { qrModules } from "../../src/kit/components/qr-code/encode.ts";
import { qrCode } from "../../src/kit/html.ts";

const uri =
	"otpauth://totp/Mini%20SaaS:ada%40acme.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Mini%20SaaS";

/** The 7×7 finder: a dark ring, a light ring and a dark 3×3 core. */
const finderAt = (modules: boolean[][], x: number, y: number) =>
	Array.from({ length: 7 }, (_, dy) =>
		Array.from({ length: 7 }, (_, dx) => (modules[y + dy]![x + dx] ? "#" : ".")).join(""),
	).join("/");
const FINDER = "#######/#.....#/#.###.#/#.###.#/#.###.#/#.....#/#######";

describe("Ui.qrCode", () => {
	it("picks the smallest version the text fits", () => {
		expect(qrModules("hi").length).toBe(21); // version 1
		expect(qrModules(uri).length).toBe(41); // version 6
		// 122 bytes is version 7's most at M, by the standard's table; one more needs version 8.
		expect(qrModules("x".repeat(122)).length).toBe(45);
		expect(qrModules("x".repeat(123)).length).toBe(49);
		expect(qrModules("x".repeat(2331)).length).toBe(177); // version 40 at M
		expect(() => qrModules("x".repeat(2332))).toThrow(/don't fit/);
	});

	it("draws the finders, timing and format of the standard", () => {
		const modules = qrModules(uri);
		const size = modules.length;
		expect(finderAt(modules, 0, 0)).toBe(FINDER);
		expect(finderAt(modules, size - 7, 0)).toBe(FINDER);
		expect(finderAt(modules, 0, size - 7)).toBe(FINDER);
		const timing = modules[6]!.slice(8, size - 8).map((dark, i) => dark === (i % 2 === 0));
		expect(timing.every(Boolean)).toBe(true);
		expect(modules[size - 8]![8]).toBe(true); // the dark module
		// Both copies of the format bits agree.
		const first = [0, 1, 2, 3, 4, 5, 7, 8].map((y) => modules[y]![8]);
		const second = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => modules[8]![size - 1 - i]);
		expect(first).toEqual(second);
	});

	it("is the same code for the same text", () => {
		expect(qrModules(uri, "Q")).toEqual(qrModules(uri, "Q"));
		expect(qrModules(uri, "L")).not.toEqual(qrModules(uri, "H"));
	});

	it("draws an SVG with a quiet zone, named for screen readers", () => {
		const svg = qrCode({ value: "hi", label: "Scan me" }).toString();
		expect(svg).toContain('viewBox="0 0 29 29"');
		expect(svg).toContain('role="img"');
		expect(svg).toContain('aria-label="Scan me"');
		expect(svg).toMatch(/<path d="M4 4h7v1h-7z/);
	});
});
