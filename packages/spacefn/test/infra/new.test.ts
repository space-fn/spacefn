import { describe, expect, it } from "@effect/vitest";

import { createArgs, packageManager } from "../../src/infra/commands/new.ts";

describe("space new", () => {
	it("creates the app with the package manager that ran space", () => {
		expect(packageManager("pnpm/10.4.0 npm/? node/v24.0.0 linux x64")).toBe("pnpm");
		expect(packageManager("bun/1.3.0 npm/? node/v24.3.0 linux x64")).toBe("bun");
		expect(packageManager(undefined)).toBe("npm");
		expect(createArgs("shop", "node")).toEqual(["create", "spacefn", "shop", "--platform", "node"]);
		expect(createArgs("shop", undefined)).toEqual(["create", "spacefn", "shop"]);
	});
});
