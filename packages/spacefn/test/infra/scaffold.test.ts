import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { gen } from "spacefn/internal/codegen";

import { loadInfra } from "../../src/infra/load-infra.ts";
import scaffold, { parseField, parseFields } from "../../src/infra/make/scaffold.ts";
import { fixtureApp } from "./fixture.ts";

const none = Option.none<string>();

const run = (
	root: string,
	name: string,
	fields: readonly string[],
	db: string,
	{ force = false, api = false } = {},
) =>
	scaffold.run(root, {
		name,
		fields: fields as [string, ...string[]],
		db: Option.some(db),
		app: none,
		api,
		force,
	});

describe("make:scaffold fields", () => {
	it.effect("reads name:type, a trailing ? and belongsTo", () =>
		Effect.gen(function* () {
			expect(yield* parseFields(["title:string", "body:text?", "published_at:datetime?"])).toEqual([
				{ kind: "column", name: "title", type: "string", nullable: false },
				{ kind: "column", name: "body", type: "text", nullable: true },
				{ kind: "column", name: "publishedAt", type: "datetime", nullable: true },
			]);
			expect(yield* parseField("author:belongsTo:user")).toEqual({
				kind: "belongsTo",
				name: "author",
				Model: "User",
				nullable: false,
			});
		}),
	);

	it.effect("lists the types when one is unknown", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(parseField("title:varchar"));
			expect(error.message).toBe('"title:varchar": "varchar" isn\'t a field type');
			expect(error.hint).toBe(
				"The types are string, text, int, number, boolean, date, datetime, json, and name:belongsTo:Model.",
			);
		}),
	);

	it.effect("refuses its own fields, a nullable boolean and a field named twice", () =>
		Effect.gen(function* () {
			expect((yield* Effect.flip(parseField("created_at:datetime"))).message).toBe(
				"createdAt is the scaffold's own field",
			);
			expect((yield* Effect.flip(parseField("done:boolean?"))).message).toBe(
				'"done:boolean?": a boolean field can\'t be nullable',
			);
			expect((yield* Effect.flip(parseField("author:belongsTo"))).message).toBe(
				'"author:belongsTo" doesn\'t name its Model',
			);
			expect((yield* Effect.flip(parseFields(["title:string", "title:text"]))).message).toBe(
				"title named twice",
			);
		}),
	);
});

describe("space make:scaffold", () => {
	it.live(
		"writes a module whose test passes and that typechecks, and refuses to overwrite it",
		() =>
			Effect.gen(function* () {
				const { root, data } = yield* Effect.acquireRelease(
					Effect.promise(() => fixtureApp("mini-shopify")),
					(fixture) => Effect.promise(fixture.cleanup),
				);
				const fields = [
					"title:string",
					"body:text?",
					"pinned:boolean",
					"rank:int",
					"score:number?",
					"due_on:date?",
					"remind_at:datetime?",
					"meta:json",
				];
				const written = yield* run(root, "Note", fields, "platform");
				expect(written.map(({ file, action }) => `${action} ${file}`)).toEqual([
					"created modules/notes/models.ts",
					expect.stringMatching(
						/^created database\/platform\/migrations\/\d{4}_\d\d_\d\d_\d{6}_create_notes\.ts$/,
					),
					"created modules/notes/policies.ts",
					"created modules/notes/api.ts",
					"created modules/notes/api.server.ts",
					"created modules/notes/notes.ts",
					"created modules/notes/notes.test.ts",
					"created app/routes/notes/index.ts",
					"created app/routes/notes/[id].ts",
				]);
				// A relation to a Model of another database: a key without a foreign key.
				// --api: Endpoints in place of the Pages.
				const reviewFiles = yield* run(
					root,
					"Review",
					["rating:int", "author:belongsTo:User"],
					"shop",
					{ api: true },
				);
				expect(reviewFiles.slice(-2).map(({ file }) => file)).toEqual([
					"app/routes/api/reviews.ts",
					"app/routes/api/reviews/[id].ts",
				]);

				const read = (file: string) => Effect.promise(() => readFile(join(root, file), "utf8"));
				const migration = yield* read(written[1]!.file);
				expect(migration).toContain('t.text("body").nullable();');
				expect(migration).toContain('t.dateTime("remind_at").nullable();');
				expect(migration).toContain("t.timestamps();");
				const models = yield* read("modules/reviews/models.ts");
				expect(models).toContain('import { User } from "#modules/users/models.ts";');
				expect(models).toContain(
					'static author = Model.belongsTo(() => User, { foreignKey: "authorId" });',
				);
				const reviews = yield* Effect.promise(async () => {
					const { readdir } = await import("node:fs/promises");
					return readdir(join(root, "database/shop/migrations"));
				});
				const reviewMigration = yield* read(
					`database/shop/migrations/${reviews.find((file) => file.endsWith("_create_reviews.ts"))!}`,
				);
				expect(reviewMigration).toContain(
					't.foreignId("author_id"); // User is in the platform database',
				);
				const api = yield* read("modules/notes/api.ts");
				expect(api).toContain(
					'access: { authenticated: NotePolicy.can("update", ({ payload }) => Note.find(payload.id)) },',
				);
				expect(yield* read("app/routes/notes/index.ts")).toContain(
					"Ui.table(h, h.queries.notes, {",
				);
				expect(yield* read("app/routes/api/reviews/[id].ts")).toContain(
					'access: { authenticated: ReviewPolicy.can("delete", ({ params }) => Review.find(params.id)) },',
				);
				expect(yield* read("modules/notes/policies.ts")).toContain(
					"before: () => true, // TODO: who may?",
				);

				// Again: nothing is written, and every clash is listed.
				const clash = yield* Effect.flip(run(root, "Note", ["title:string"], "platform"));
				expect(clash.message).toContain(
					"The Scaffold would overwrite 9 files: modules/notes/models.ts,",
				);
				expect(clash.message).toContain(written[1]!.file);
				const forced = yield* run(root, "Note", fields, "platform", { force: true });
				expect(forced.map(({ action }) => action)).toEqual(Array(9).fill("updated"));
				expect(forced[1]!.file).toBe(written[1]!.file);

				// The App's env, which the scaffolded test leaves to the App.
				const test = join(root, "modules/notes/notes.test.ts");
				const env = `const env = { SPACE_DATA_DIR: ${JSON.stringify(data)}, AUTH_SECRET: "a-test-secret-that-is-long-enough!", APP_URL: "http://app.test" };`;
				yield* Effect.promise(async () =>
					writeFile(test, (await readFile(test, "utf8")).replace("const env = {};", env)),
				);

				yield* gen(root, "dev", yield* loadInfra(root));
				const tsrs = spawnSync(
					join(root, "node_modules", ".bin", "tsrs"),
					["--noEmit", "-p", root],
					{
						encoding: "utf8",
					},
				);
				expect(tsrs.stdout + tsrs.stderr).toBe("");
				const vitest = spawnSync(
					join(root, "node_modules", ".bin", "vitest"),
					["run", "--config", "configs/vitest.ts", "modules/notes/notes.test.ts"],
					{ cwd: root, encoding: "utf8", env: { ...process.env, CI: "1" } },
				);
				expect(vitest.stdout + vitest.stderr).toContain("2 passed");
				expect(vitest.status).toBe(0);
			}).pipe(Effect.scoped),
		180_000,
	);
});
