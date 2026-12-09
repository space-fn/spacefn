import { globSync, readFileSync } from "node:fs";

import { describe, expect, it } from "@effect/vitest";
import { Layer } from "effect";

import { Env } from "../../src/env.ts";
import {
	appUrl,
	caddyfile,
	containerHealth,
	containerLimits,
	dockerEnvironment,
	imageArgs,
	runsClickHouse,
} from "../../src/infra/bun.ts";
import { encrypted, STATE_PASSPHRASE } from "../../src/infra/stack.ts";
import { ClickHouse } from "../../src/observe.ts";
import { INFRA } from "../../src/resource.ts";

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

describe("containerLimits", () => {
	it("publishes on this machine only, with no capability and read-only files", () => {
		const limits = containerLimits({}, 3000);
		expect(limits.ports).toEqual([{ external: "127.0.0.1:3000", internal: 3000 }]);
		expect(limits.capDrop).toEqual(["ALL"]);
		expect(limits.noNewPrivileges).toBe(true);
		expect(limits.readOnlyRootFilesystem).toBe(true);
		expect(limits.tmpfs).toEqual([{ path: "/tmp", mode: 0o1777 }]);
		expect("memory" in limits).toBe(false);
	});

	it("takes another host, writable files and a memory limit when asked", () => {
		const limits = containerLimits({ host: "0.0.0.0", writable: true, memory: "512 MB" }, 3001);
		expect(limits.ports[0]!.external).toBe("0.0.0.0:3001");
		expect("readOnlyRootFilesystem" in limits).toBe(false);
		expect(limits.memory).toBe("512m");
		expect(limits.capDrop).toEqual(["ALL"]);
	});
});

describe("Observe's Telemetry store on Bun", () => {
	it("runs a ClickHouse container only for a store with no URL", () => {
		expect(runsClickHouse(undefined)).toBe(false);
		expect(runsClickHouse(ClickHouse.make("telemetry")[INFRA])).toBe(true);
		const own = ClickHouse.make("telemetry", { url: Env.secret("CLICKHOUSE_URL") });
		expect(runsClickHouse(own[INFRA])).toBe(false);
	});
});

describe("Deploying to another Docker", () => {
	it("points the Docker CLI at a host URL or a named context", () => {
		expect(dockerEnvironment(undefined)).toEqual({});
		expect(dockerEnvironment("ssh://pi@raspberrypi.local")).toEqual({
			DOCKER_HOST: "ssh://pi@raspberrypi.local",
		});
		expect(dockerEnvironment("homelab")).toEqual({ DOCKER_CONTEXT: "homelab" });
	});

	it("reports the remote machine's URL only when its port is published past loopback", () => {
		expect(appUrl({}, 3000)).toBe("http://localhost:3000");
		expect(appUrl({ context: "ssh://pi@raspberrypi.local" }, 3000)).toBe("http://localhost:3000");
		expect(appUrl({ context: "ssh://pi@raspberrypi.local", host: "0.0.0.0" }, 3001)).toBe(
			"http://raspberrypi.local:3001",
		);
		expect(appUrl({ context: "homelab", host: "0.0.0.0" }, 3000)).toBe("http://localhost:3000");
	});
});

describe("HTTPS through Caddy", () => {
	it("serves each domain from the port of the App at its index", () => {
		expect(caddyfile({})).toBe("");
		expect(caddyfile({ port: 8080, domains: ["shop.example.com", "admin.example.com"] })).toBe(
			"shop.example.com {\n\treverse_proxy 127.0.0.1:8080\n}\n\n" +
				"admin.example.com {\n\treverse_proxy 127.0.0.1:8081\n}\n",
		);
	});
});

describe("Image build args", () => {
	const root = new URL("../../../../", import.meta.url).pathname;
	const dockerfiles = globSync(
		["packages/create-spacefn/platforms/bun/configs/Dockerfile", "examples/*/configs/Dockerfile"],
		{ cwd: root },
	);

	it.each(dockerfiles)("%s declares each one where vite build runs", (file) => {
		const stages = readFileSync(root + file, "utf8")
			.split(/^FROM /m)
			.slice(1);
		const building = stages.filter((stage) => stage.includes("vite build"));
		for (const stage of building.length > 0 ? building : stages)
			for (const key of Object.keys(imageArgs({ name: "admin" })))
				expect(stage).toMatch(new RegExp(`^ARG ${key}\\b`, "m"));
	});

	// vite build writes a Stack's Apps to dist/<app>/, so the image takes the one it built.
	it.each(dockerfiles)("%s runs the App it built", (file) => {
		const runner = readFileSync(root + file, "utf8")
			.split(/^FROM /m)
			.at(-1)!;
		expect(runner).toMatch(/^ARG SPACE_APP\b/m);
		expect(runner).toMatch(/^COPY (--from=build \/app\/)?dist\/\$\{SPACE_APP\} \.$/m);
	});

	it("finds the Dockerfiles", () => expect(dockerfiles.length).toBeGreaterThanOrEqual(7));
});
