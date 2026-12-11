import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Layer, Logger, Option, Redacted, Schema, type Scope } from "effect";

import type { DbConnection } from "../../../src/db/connection.ts";
import { database } from "../../../src/db/database.ts";
import * as Attachment from "../../../src/db/model/attachment-ns.ts";
import * as Model from "../../../src/db/model/index.ts";
import { BlobError, memoryBlob, type BlobShape } from "../../../src/services/blob.ts";
import { Bucket } from "../../../src/services/bucket.ts";
import { Crypt } from "../../../src/services/crypt.ts";
import { compileScript, Migration } from "../../../src/sql/schema/index.ts";
import { memoryDatabase, memoryPostgres } from "../../../src/testing/platform.ts";

const schema = Migration.make((schema) => {
	schema.create("users", (t) => {
		t.id();
		t.string("name");
		t.attachment("avatar");
		t.dateTime("deleted_at").nullable();
	});
	schema.create("documents", (t) => {
		t.id();
		t.string("title").unique();
		t.attachment("file");
	});
});

const migrations = (dialect: "sqlite" | "postgres") =>
	[{ id: "2026_01_01_000000_create_files", sql: compileScript(schema.ops, dialect) }] as const;

interface Tables {
	users: { id: "bigInteger"; name: "string"; avatar: "json?"; deleted_at: "dateTime?" };
	documents: { id: "bigInteger"; title: "string"; file: "json?" };
}

class FilesDb extends database<FilesDb, {}>()({
	name: "files",
	migrations: migrations("sqlite"),
	queries: {},
}) {
	declare readonly "~spacefn/tables": Tables;
}

const Uploads = Bucket.make("uploads", { directUploads: true });

class User extends Model.Class<User>("User")(
	{
		id: Model.Id,
		name: Schema.String,
		avatar: Attachment.field(Uploads, {
			types: ["image/png", "image/jpeg"],
			maxBytes: 64,
			variants: { thumb: { width: 8, height: 8 } },
		}),
		deletedAt: Model.DeletedAt,
	},
	{ table: "users", db: FilesDb, softDeletes: true },
) {}

class Document extends Model.Class<Document>("Document")(
	{
		id: Model.Id,
		title: Schema.String,
		file: Attachment.field(Uploads, { types: ["application/pdf"], maxBytes: 64 }),
	},
	{ table: "documents", db: FilesDb },
) {}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PDF = new TextEncoder().encode("%PDF-1.7 hello");
const png = (name = "me.png") => new File([PNG], name, { type: "image/png" });

/** The objects in the bucket, shared across one test's layer. */
const setup = (capability?: (store: BlobShape) => BlobShape) => {
	const store = memoryBlob();
	const bucket = capability ? capability(store) : store;
	return {
		store,
		layer: (connect: () => Effect.Effect<DbConnection, unknown, Scope.Scope>) =>
			Layer.mergeAll(
				FilesDb.layer(connect(), { migrate: false }).pipe(Layer.fresh),
				Uploads.layer.pipe(Layer.provide(Layer.succeed(Bucket, { open: () => bucket }))),
				Layer.succeed(Crypt.Key, Redacted.make(Crypt.generateKey())),
				Layer.succeed(Crypt.PreviousKeys, undefined),
			),
	};
};

const keys = (store: BlobShape) => Effect.runSync(store.list());

const dialects = [
	{ name: "SQLite", connect: () => memoryDatabase(migrations("sqlite")) },
	{ name: "PGlite", connect: () => memoryPostgres(migrations("postgres")) },
];

describe.each(dialects)("Attachment on $name", ({ connect }) => {
	it.effect("stores a file under a key the framework picks", () => {
		const { store, layer } = setup();
		return Effect.gen(function* () {
			const user = yield* User.create({ name: "Ada", avatar: yield* Attachment.store(png()) });
			expect(user.avatar).toMatchObject({
				filename: "me.png",
				size: PNG.byteLength,
				contentType: "image/png",
			});
			expect(user.avatar!.key).toMatch(/^users\/avatar\/[0-9a-f]{32}\/me\.png$/);
			expect(keys(store)).toEqual([user.avatar!.key]);

			const found = yield* User.findOrFail(user.id);
			expect(found.avatar!.key).toBe(user.avatar!.key);
			const url = yield* found.avatar!.url();
			expect(url).toMatch(
				/^\/_space\/blob\/uploads\/users%2Favatar%2F.+\?exp=\d+&sig=.+&inline=1$/,
			);
			expect(yield* found.avatar!.url("thumb")).toContain("variants%2Fthumb%2Fusers%2Favatar");

			const bare = yield* User.create({ name: "Bo" });
			expect(bare.avatar).toBeNull();
		}).pipe(Effect.provide(layer(connect)));
	});

	it.effect("checks the size and the type the bytes prove", () => {
		const { store, layer } = setup();
		return Effect.gen(function* () {
			const big = new File([new Uint8Array(65)], "big.png", { type: "image/png" });
			const tooLarge = yield* Effect.flip(
				User.create({ name: "A", avatar: yield* Attachment.store(big) }),
			);
			expect(tooLarge._tag).toBe("PayloadTooLarge");

			// Claims PNG, but its bytes don't prove it.
			const fake = new File(["<svg></svg>"], "x.png", { type: "image/png" });
			const wrong = yield* Effect.flip(
				User.create({ name: "B", avatar: yield* Attachment.store(fake) }),
			);
			expect(wrong._tag).toBe("UnsupportedMediaType");

			// A real PDF where only images go.
			const pdf = new File([PDF], "doc.png", { type: "image/png" });
			const notImage = yield* Effect.flip(
				User.create({ name: "C", avatar: yield* Attachment.store(pdf) }),
			);
			expect(notImage._tag).toBe("UnsupportedMediaType");
			expect(keys(store)).toEqual([]);
		}).pipe(Effect.provide(layer(connect)));
	});

	it.effect("deletes the old file once a replacement commits", () => {
		const { store, layer } = setup();
		return Effect.gen(function* () {
			const user = yield* User.create({
				name: "Ada",
				avatar: yield* Attachment.store(png("a.png")),
			});
			const old = user.avatar!.key;
			yield* store.put(`variants/thumb/${old}`, "thumb");

			const replaced = yield* FilesDb.transaction(
				Effect.gen(function* () {
					const replaced = yield* user.update({ avatar: yield* Attachment.store(png("b.png")) });
					// Still there until the transaction commits.
					expect(keys(store)).toContain(old);
					return replaced;
				}),
			);
			expect(replaced.avatar!.filename).toBe("b.png");
			expect(keys(store)).toEqual([replaced.avatar!.key]);

			const cleared = yield* replaced.update({ avatar: null });
			expect(cleared.avatar).toBeNull();
			expect(keys(store)).toEqual([]);
		}).pipe(Effect.provide(layer(connect)));
	});

	it.effect("keeps the file when a transaction rolls back the replacement", () => {
		const { store, layer } = setup();
		return Effect.gen(function* () {
			const user = yield* User.create({ name: "Ada", avatar: yield* Attachment.store(png()) });
			const old = user.avatar!.key;
			yield* FilesDb.transaction(
				Effect.gen(function* () {
					yield* user.update({ avatar: yield* Attachment.store(png("b.png")) });
					return yield* Effect.fail("undo");
				}),
			).pipe(Effect.ignore);
			expect(keys(store)).toContain(old);
			expect((yield* User.findOrFail(user.id)).avatar!.key).toBe(old);
		}).pipe(Effect.provide(layer(connect)));
	});

	it.effect("keeps the file on a soft delete and deletes it on a force delete", () => {
		const { store, layer } = setup();
		return Effect.gen(function* () {
			const user = yield* User.create({ name: "Ada", avatar: yield* Attachment.store(png()) });
			yield* user.delete();
			expect(keys(store)).toEqual([user.avatar!.key]);
			yield* user.forceDelete();
			expect(keys(store)).toEqual([]);
		}).pipe(Effect.provide(layer(connect)));
	});

	it.effect("deletes the file with its row, and the one a failed insert wrote", () => {
		const { store, layer } = setup();
		return Effect.gen(function* () {
			const file = new File([PDF], "a.pdf", { type: "application/pdf" });
			const doc = yield* Document.create({ title: "A", file: yield* Attachment.store(file) });
			expect(doc.file!.contentType).toBe("application/pdf");

			// The title is taken, so the row isn't saved and its file goes.
			const clash = yield* Effect.exit(
				Document.create({ title: "A", file: yield* Attachment.store(file) }),
			);
			expect(Exit.isFailure(clash)).toBe(true);
			expect(keys(store)).toEqual([doc.file!.key]);

			yield* doc.delete();
			expect(keys(store)).toEqual([]);
		}).pipe(Effect.provide(layer(connect)));
	});

	it.effect("keeps an .html file under a key Laravel Cloud won't delete", () => {
		const { layer } = setup();
		return Effect.gen(function* () {
			const upload = yield* User.avatar.presignUpload({
				filename: "page.html",
				contentType: "image/png",
				size: PNG.byteLength,
			});
			expect(upload.key).toMatch(/\/page\.html_$/);
		}).pipe(Effect.provide(layer(connect)));
	});

	it.effect("takes a Direct upload back with its token, after checking its bytes", () => {
		const { store, layer } = setup();
		return Effect.gen(function* () {
			const upload = yield* User.avatar.presignUpload({
				filename: "up.png",
				contentType: "image/png",
				size: PNG.byteLength,
			});
			expect(upload.key).toMatch(/^users\/avatar\/[0-9a-f]{32}\/up\.png$/);
			yield* store.put(upload.key, PNG, { contentType: "image/png" });
			const user = yield* User.create({
				name: "Ada",
				avatar: yield* Attachment.fromUpload(upload.token),
			});
			expect(user.avatar).toMatchObject({ key: upload.key, filename: "up.png", size: 12 });

			const altered = upload.token.replace("users/avatar/", "documents/file/");
			const foreign = yield* Effect.flip(
				Document.create({ title: "x", file: yield* Attachment.fromUpload(altered) }),
			);
			expect(foreign._tag).toBe("BadRequest");

			// Uploaded as a PNG, but it isn't one: refused and deleted.
			const fake = yield* User.avatar.presignUpload({
				filename: "f.png",
				contentType: "image/png",
				size: 3,
			});
			yield* store.put(fake.key, "abc", { contentType: "image/png" });
			const refused = yield* Effect.flip(
				User.create({ name: "Bo", avatar: yield* Attachment.fromUpload(fake.token) }),
			);
			expect(refused._tag).toBe("UnsupportedMediaType");
			expect(Option.isNone(yield* store.open(fake.key))).toBe(true);

			const tooLarge = yield* Effect.flip(
				User.avatar.presignUpload({ filename: "b.png", contentType: "image/png", size: 65 }),
			);
			expect(tooLarge._tag).toBe("PayloadTooLarge");
		}).pipe(Effect.provide(layer(connect)));
	});

	it.effect("logs a warning when the old file can't be deleted", () => {
		const { store, layer } = setup((store) => ({
			...store,
			delete: (key) => Effect.fail(new BlobError({ operation: "delete", key })),
		}));
		const warnings: string[] = [];
		const logger = Logger.make(({ logLevel, message }) => {
			if (logLevel === "Warn") warnings.push(String((message as unknown[])[0]));
		});
		return Effect.gen(function* () {
			const user = yield* User.create({ name: "Ada", avatar: yield* Attachment.store(png()) });
			const updated = yield* user.update({ avatar: null });
			expect(updated.avatar).toBeNull();
			expect(keys(store)).toHaveLength(1);
			expect(warnings[0]).toMatch(/^Couldn't delete Attachment uploads\/users\/avatar\//);
		}).pipe(Effect.provide(layer(connect)), Effect.provide(Logger.layer([logger])));
	});

	it.effect("refuses an Attachment in a bulk update", () => {
		const { layer } = setup();
		return Effect.gen(function* () {
			const exit = yield* Effect.exit(
				User.query().update({ avatar: yield* Attachment.store(png()) }),
			);
			expect(Exit.isFailure(exit) && String(exit.cause)).toMatch(/set avatar, an Attachment/);
		}).pipe(Effect.provide(layer(connect)));
	});
});

describe("Attachment.field", () => {
	it("refuses a Variant without a size in whole pixels, or with a name a key can't hold", () => {
		const declare = (variants: Record<string, Attachment.VariantSpec>) => () =>
			Attachment.field(Uploads, { types: ["image/png"], maxBytes: 64, variants });
		expect(declare({ thumb: {} })).toThrow("Variant thumb: give a width or a height");
		expect(declare({ thumb: { width: 0 } })).toThrow("in whole pixels");
		expect(declare({ thumb: { width: 8, height: 2.5 } })).toThrow("in whole pixels");
		expect(declare({ "a/b": { width: 8 } })).toThrow('Variant name "a/b"');
		expect(declare({ thumb: { height: 8, fit: "contain" } })).not.toThrow();
	});
});
