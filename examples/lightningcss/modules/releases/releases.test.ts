import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import { Releases } from "#infra/app.ts";

describe("the release notes", () => {
	it.effect("lists each release, newest first", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Releases);
			const response = yield* app.fetch("/");
			const page = yield* Effect.promise(() => response.text());
			expect(page.indexOf("1.1.0")).toBeLessThan(page.indexOf("1.0.0"));
			expect(page).toContain('<time datetime="2026-10-01">');
			expect(page).toContain("Release notes</title>");
		}),
	);
});
