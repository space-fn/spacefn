import { Layer } from "effect";
import { memoryServices, testApp, testEnv } from "spacefn/testing";
import { describe, expect, it } from "vitest";

import { TeamName } from "#infra/env.ts";
import { manifest } from "#space/manifest.ts";

import * as Team from "./team.ts";

const app = () =>
	testApp(
		manifest,
		Layer.mergeAll(memoryServices, TeamName.layer.pipe(Layer.provide(testEnv({})))),
	);

describe("the team page", () => {
	it("lists everyone as cards, under the team's name", async () => {
		await using team = app();
		const page = await (await team.fetch("/")).text();
		expect(page).toContain(">The team</h1>");
		expect(page).toContain("The team</title>");
		expect(page.match(/<article/g)).toHaveLength(4);
	});
});

describe("search", () => {
	it("matches a name or a role, ignoring case", () => {
		expect(Team.search("design").map((member) => member.name)).toEqual(["Hedy"]);
		expect(Team.search("ENG").map((member) => member.name)).toEqual(["Ada", "Grace"]);
		expect(Team.search("nobody")).toEqual([]);
	});
});
