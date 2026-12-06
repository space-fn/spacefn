import { describe, expect, it } from "@effect/vitest";
import { Layer } from "effect";

import { containerHealth } from "../../src/infra/node.ts";
import { encrypted, STATE_PASSPHRASE } from "../../src/infra/stack.ts";

describe("containerHealth", () => {
	it("waits while the container starts, and for its first health check", () => {
		expect(containerHealth({ Status: "created" })).toBe("wait");
		expect(containerHealth({ Status: "running", Health: { Status: "starting" } })).toBe("wait");
	});

	it("is up once healthy, or running with no health check to pass", () => {
		expect(containerHealth({ Status: "running", Health: { Status: "healthy" } })).toBe("up");
		expect(containerHealth({ Status: "running" })).toBe("up");
	});

	it("is down when it exited, restarts in a loop or fails its check", () => {
		expect(containerHealth({ Status: "exited" })).toBe("down");
		expect(containerHealth({ Status: "restarting" })).toBe("down");
		expect(containerHealth({ Status: "running", Health: { Status: "unhealthy" } })).toBe("down");
	});
});

describe("deploy state", () => {
	it("is encrypted only when the passphrase is set", () => {
		const state = Layer.empty as unknown as Layer.Layer<any, never, any>;
		expect(encrypted(state, {})).toBe(state);
		expect(encrypted(state, { [STATE_PASSPHRASE]: "" })).toBe(state);
		expect(encrypted(state, { [STATE_PASSPHRASE]: "long and random" })).not.toBe(state);
	});
});
