import { describe, expect, it } from "vitest";

import { Aws } from "../../src/infra/aws.ts";
import { Cloudflare } from "../../src/infra/cloudflare.ts";
import { Node } from "../../src/infra/node.ts";
import { megabytes } from "../../src/infra/size.ts";

describe("a memory Size", () => {
	it("is whole megabytes, with 1 GB as 1024 MB", () => {
		expect(megabytes("512 MB")).toBe(512);
		expect(megabytes("2 GB")).toBe(2048);
		expect(megabytes("0.5 GB")).toBe(512);
	});

	it("throws when it isn't a positive whole number of megabytes", () => {
		expect(() => megabytes("0 MB")).toThrow(/is not a size/);
		expect(() => megabytes("1.5 MB")).toThrow(/is not a size/);
		expect(() => megabytes("512MB" as never)).toThrow(/is not a size/);
	});
});

describe("every Platform's memory", () => {
	it("is taken by each Platform", () => {
		expect(Cloudflare.make({ memory: "128 MB" }).name).toBe("cloudflare");
		expect(Aws.make({ memory: "512 MB" }).name).toBe("aws");
		expect(Node.make({ memory: "2 GB" }).name).toBe("node");
	});

	it("stops at what the Platform can give", () => {
		expect(() => Cloudflare.make({ memory: "256 MB" })).toThrow(/can't be raised/);
		expect(() => Aws.make({ memory: "64 MB" })).toThrow(/128 MB to 10240 MB/);
		expect(() => Aws.make({ memory: "11 GB" })).toThrow(/128 MB to 10240 MB/);
	});
});
