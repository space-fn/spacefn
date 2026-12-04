import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import { Team as TeamApp } from "#infra/app.ts";

import * as Team from "./team.ts";

describe("the team page", () => {
	it.effect("lists everyone as cards, under the team's name", () =>
		Effect.gen(function* () {
			const app = yield* testApp(TeamApp);
			const response = yield* app.fetch("/");
			const page = yield* Effect.promise(() => response.text());
			expect(page).toContain(">The team</h1>");
			expect(page).toContain("The team</title>");
			expect(page.match(/<article/g)).toHaveLength(4);
		}),
	);
});

describe("search", () => {
	it("matches a name or a role, ignoring case", () => {
		expect(Team.search("design").map((member) => member.name)).toEqual(["Hedy"]);
		expect(Team.search("ENG").map((member) => member.name)).toEqual(["Ada", "Grace"]);
		expect(Team.search("nobody")).toEqual([]);
	});
});
