import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Redacted, Schema } from "effect";

import { database } from "../src/db/database.ts";
import * as Model from "../src/db/model/index.ts";
import { sqlFor } from "../src/db/model/query.ts";
import { ciphertext, Crypt, DecryptError } from "../src/services/crypt.ts";
import { memoryDatabase } from "../src/testing/index.ts";

const keys = (current: string, previous?: string) =>
	Layer.mergeAll(
		Layer.succeed(Crypt.Key, Redacted.make(current)),
		Layer.succeed(Crypt.PreviousKeys, previous === undefined ? undefined : Redacted.make(previous)),
	);

const first = Crypt.generateKey();
const second = Crypt.generateKey();

class SecretDb extends database<SecretDb, {}>()({
	name: "secrets",
	migrations: [
		{
			id: "0001_accounts",
			sql: "CREATE TABLE accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, api_token TEXT NOT NULL, webhook_secret TEXT NOT NULL);",
		},
	],
	queries: {},
}) {}

class Account extends Model.Class<Account>("Account")(
	{
		id: Model.Id,
		name: Schema.String,
		api_token: Crypt.encrypted(Schema.String),
		webhook_secret: Crypt.encrypted(Schema.NullOr(Schema.String), {
			context: "accounts.webhook_secret",
			sensitive: true,
		}),
	},
	{ table: "accounts", db: SecretDb },
) {}

describe("Crypt", () => {
	it.effect("encrypts with a fresh nonce each time, and decrypts", () =>
		Effect.gen(function* () {
			const a = yield* Crypt.encrypt("sk_live_1");
			const b = yield* Crypt.encrypt("sk_live_1");
			expect(a).toMatch(/^v1\.[\w-]+\.[\w-]+$/);
			expect(a).not.toBe(b);
			expect(yield* Crypt.decrypt(a)).toBe("sk_live_1");
			// Changes the last character whatever it is, so it never matches by chance.
			const tampered = `${a.slice(0, -1)}${a.endsWith("A") ? "B" : "A"}`;
			expect(yield* Effect.flip(Crypt.decrypt(tampered))).toBeInstanceOf(DecryptError);
		}).pipe(Effect.provide(keys(first))),
	);

	it.effect("decrypts only in the context it was encrypted in", () =>
		Effect.gen(function* () {
			const sealed = yield* Crypt.encrypt("sk_live_1", "accounts.api_token:1");
			expect(yield* Crypt.decrypt(sealed, "accounts.api_token:1")).toBe("sk_live_1");
			for (const context of ["accounts.api_token:2", undefined])
				expect(yield* Effect.flip(Crypt.decrypt(sealed, context))).toBeInstanceOf(DecryptError);
		}).pipe(Effect.provide(keys(first))),
	);

	it.effect("binds a field with a context to its column", () =>
		Effect.gen(function* () {
			const token = Schema.toCodecJson(ciphertext(Schema.String, "accounts.api_token"));
			const other = Schema.toCodecJson(ciphertext(Schema.String, "accounts.webhook_secret"));
			const stored = yield* Schema.encodeEffect(token)("sk_live_1");
			expect(yield* Schema.decodeEffect(token)(stored)).toBe("sk_live_1");
			expect((yield* Effect.flip(Schema.decodeEffect(other)(stored)))._tag).toBe("SchemaError");
		}).pipe(Effect.provide(keys(first))),
	);

	it.effect("decrypts with APP_PREVIOUS_KEYS after a rotation", () =>
		Effect.gen(function* () {
			const old = yield* Effect.provide(Crypt.encrypt("hello"), keys(first));
			expect(yield* Effect.provide(Crypt.decrypt(old), keys(second, `${first}`))).toBe("hello");
			const lost = yield* Effect.flip(Effect.provide(Crypt.decrypt(old), keys(second)));
			expect(lost.message).toContain("No key decrypts it");
		}),
	);

	it.effect("stores an encrypted Model field encrypted, and reads it decrypted", () =>
		Effect.gen(function* () {
			const account = yield* Account.create({
				name: "Stripe",
				api_token: "sk_live_1",
				webhook_secret: null,
			});
			expect(account.api_token).toBe("sk_live_1");
			const sql = yield* sqlFor(Account);
			const [row] = yield* sql<{ api_token: string }>`SELECT api_token FROM accounts`;
			expect(row!.api_token).toMatch(/^v1\./);
			expect(row!.api_token).not.toContain("sk_live_1");
			const found = yield* Account.findOrFail(account.id);
			expect(found.api_token).toBe("sk_live_1");
			const renamed = yield* found.update({ api_token: "sk_live_2" });
			expect(renamed.api_token).toBe("sk_live_2");
			// The browser's form of it is the value, not the ciphertext.
			expect(Schema.encodeSync(Account.json)(renamed)).toMatchObject({ api_token: "sk_live_2" });
		}).pipe(
			Effect.provide(
				Layer.mergeAll(keys(first), SecretDb.layer(memoryDatabase(SecretDb.definition.migrations))),
			),
		),
	);

	it.effect("keeps a sensitive encrypted field out of the Model's JSON", () =>
		Effect.gen(function* () {
			const account = yield* Account.create({
				name: "Stripe",
				api_token: "sk_live_1",
				webhook_secret: "whsec_1",
			});
			expect((yield* Account.findOrFail(account.id)).webhook_secret).toBe("whsec_1");
			const sql = yield* sqlFor(Account);
			const [row] = yield* sql<{ webhook_secret: string }>`SELECT webhook_secret FROM accounts`;
			expect(row!.webhook_secret).toMatch(/^v1\./);
			expect(Schema.encodeSync(Account.json)(account)).not.toHaveProperty("webhook_secret");
		}).pipe(
			Effect.provide(
				Layer.mergeAll(keys(first), SecretDb.layer(memoryDatabase(SecretDb.definition.migrations))),
			),
		),
	);

	it.effect("names the previous key that isn't one", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(
				Crypt.encrypt("x").pipe(Effect.provide(keys(first, `${second},oops`))),
			);
			expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toContain(
				"Key 2 of APP_PREVIOUS_KEYS isn't a key",
			);
		}),
	);

	it.effect("dies without APP_KEY, saying how to make one", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(Crypt.encrypt("x"));
			expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toContain(
				"This App has no APP_KEY",
			);
		}),
	);
});
