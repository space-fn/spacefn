import { describe, expect, it } from "vitest";

import { pathOf } from "./uri";

describe("pathOf", () => {
	it("reads a file URI as a path, escapes undone", () => {
		expect(pathOf("file:///home/ada/my%20app/a.ts")).toBe("/home/ada/my app/a.ts");
	});

	it("leaves other schemes alone", () => {
		expect(pathOf("untitled:Untitled-1")).toBe("untitled:Untitled-1");
	});
});
