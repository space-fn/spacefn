import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { Config, ConfigProvider, Effect, Exit, Fiber, Layer, Schema, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { transactional } from "../src/db/connection.ts";
import { database } from "../src/db/database.ts";
import * as Model from "../src/db/model/index.ts";
import { sqlFor } from "../src/db/model/query.ts";
import { JobDispatcher, runEnvelope, type AnyJob } from "../src/jobs/job.ts";
import { Notification, Notifications, Notify, NotifyOutbox } from "../src/notifications/index.ts";
import { Bus, topicOf } from "../src/services/bus.ts";
import { Mail, Mailable, MailOutbox } from "../src/services/mail/index.ts";
import { Queue } from "../src/services/queue.ts";

const migrations = [
	{
		id: "2026_01_01_000000_create_users",
		sql: `CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, wants_mail INTEGER NOT NULL);
CREATE TABLE invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL);
CREATE TABLE notifications (id TEXT PRIMARY KEY, recipient_type TEXT NOT NULL, recipient_id TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL, read_at INTEGER, created_at INTEGER NOT NULL);`,
	},
] as const;

class AppDb extends database<AppDb, {}>()({ name: "app", migrations, queries: {} }) {}

class User extends Model.Class<User>("User")(
	{ id: Model.Id, email: Schema.String, wantsMail: Model.Boolean },
	{ table: "users", db: AppDb },
) {}

class Invoice extends Model.Class<Invoice>("Invoice")(
	{ id: Model.Id, number: Schema.String },
	{ table: "invoices", db: AppDb },
) {}

class InvoicePaidMail extends Mailable.Class<InvoicePaidMail>("InvoicePaidMail")(
	{ to: Schema.String, number: Schema.String },
	{ subject: (mail) => `Invoice ${mail.number} paid`, view: (h, mail) => h.p(mail.number) },
) {}

class InvoicePaid extends Notification.Class<InvoicePaid>("InvoicePaid")(
	{ invoice: Model.ref(Invoice) },
	{
		for: User,
		via: (_, to) => (to.wantsMail ? ["mail", "database"] : ["database"]),
		mail: (n, to) => new InvoicePaidMail({ to: to.email, number: n.invoice.number }),
		database: (n) => ({
			title: `Invoice ${n.invoice.number} paid`,
			href: `/invoices/${n.invoice.id}`,
		}),
	},
) {}

class Welcome extends Notification.Class<Welcome>("Welcome")(
	{ name: Schema.String },
	{ for: User, database: (n) => ({ title: `Welcome, ${n.name}` }) },
) {}

class Deployed extends Notification.Class<Deployed>("Deployed")(
	{ version: Schema.String },
	{
		for: User,
		webhook: (n, to) => ({
			url: Config.Redacted("HOOK_URL"),
			body: { text: `${n.version} is out`, to: to.email },
			headers: { authorization: "Bearer hook" },
		}),
	},
) {}

const Notices = Queue.make("notices");
const SendNotifications = Notify.job({
	queue: Notices,
	notifications: [InvoicePaid, Welcome, Deployed],
});

/** An HttpClient that keeps what was posted, and answers each with the next status. */
const hooks = (...statuses: number[]) => {
	const posted: {
		url: string;
		key: string | undefined;
		auth: string | undefined;
		body: unknown;
	}[] = [];
	const layer = Layer.succeed(
		HttpClient.HttpClient,
		HttpClient.make((request, url) =>
			Effect.sync(() => {
				const body =
					request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
				posted.push({
					url: url.toString(),
					key: request.headers["idempotency-key"],
					auth: request.headers.authorization,
					body: JSON.parse(body),
				});
				return HttpClientResponse.fromWeb(
					request,
					new Response("{}", { status: statuses.shift() ?? 200 }),
				);
			}),
		),
	);
	return {
		posted,
		layer: Layer.merge(
			layer,
			ConfigProvider.layer(ConfigProvider.fromUnknown({ HOOK_URL: "https://hooks.test/in" })),
		),
	};
};

/** Runs each dispatched Job at once, and keeps which Deliveries ran. */
const ran: string[] = [];
const inline = Layer.succeed(JobDispatcher, {
	dispatch: (job: AnyJob, envelope) =>
		Effect.gen(function* () {
			ran.push((envelope.payload as { delivery: string }).delivery);
			yield* runEnvelope(job.queue, [job], envelope, { id: "1", attempts: 1 });
		}) as never,
});

const Sqlite = SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer));
const Db = AppDb.layer(Effect.map(SqlClient.SqlClient, transactional)).pipe(
	Layer.provide(Sqlite),
	Layer.fresh,
);
const services = Layer.mergeAll(Db, Mail.memory, Bus.memory, inline);

describe("Notifications", () => {
	it.effect("queues one run per Delivery via picks, and each delivers once", () =>
		Effect.gen(function* () {
			ran.length = 0;
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			const invoice = yield* Invoice.create({ number: "INV-1" });

			yield* Notify.send(ada, new InvoicePaid({ invoice }));
			yield* Notify.send(bob, new InvoicePaid({ invoice }));
			expect(ran).toEqual(["mail", "database", "database"]);

			const sent = yield* (yield* MailOutbox).sent;
			expect(sent.map((m) => [m.to, m.subject])).toEqual([
				[["ada@example.com"], "Invoice INV-1 paid"],
			]);
			expect(sent[0]!.idempotencyKey).toMatch(/\/mail$/);

			const bell = yield* Notifications.unread(ada);
			expect(bell).toMatchObject([
				{
					type: "InvoicePaid",
					title: "Invoice INV-1 paid",
					href: `/invoices/${invoice.id}`,
					read: false,
				},
			]);
			expect(typeof bell[0]!.at).toBe("number");
			expect(yield* Notifications.unread(bob)).toHaveLength(1);
		}).pipe(Effect.provide(services)),
	);

	it.effect("marks a Recipient's notifications read, and not another's", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			yield* Notify.send(ada, new Welcome({ name: "Ada" }));
			yield* Notify.send(ada, new Welcome({ name: "again" }));
			yield* Notify.send(bob, new Welcome({ name: "Bob" }));
			const [first] = yield* Notifications.unread(ada);

			yield* Notifications.markRead(bob, first!.id);
			expect(yield* Notifications.unread(ada)).toHaveLength(2);
			yield* Notifications.markRead(ada, first!.id);
			expect(yield* Notifications.unread(ada)).toHaveLength(1);
			yield* Notifications.markAllRead(ada);
			expect(yield* Notifications.unread(ada)).toEqual([]);
			expect(yield* Notifications.unread(bob)).toHaveLength(1);
		}).pipe(Effect.provide(services)),
	);

	it.effect("lists a Recipient's notifications a page at a time, newest first, read or not", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			for (const name of ["one", "two", "three"]) {
				yield* Notify.send(ada, new Welcome({ name }));
				yield* TestClock.adjust("1 minute");
			}
			yield* Notify.send(bob, new Welcome({ name: "Bob" }));
			yield* Notifications.markAllRead(ada);

			const first = yield* Notifications.list(ada, { page: 1, perPage: 2 });
			expect(first).toMatchObject({ total: 3, page: 1, perPage: 2, pages: 2 });
			expect(first.rows.map((n) => [n.title, n.read])).toEqual([
				["Welcome, three", true],
				["Welcome, two", true],
			]);
			expect(first.rows[0]).toMatchObject({ type: "Welcome", at: 120_000 });
			const second = yield* Notifications.list(ada, { page: 2, perPage: 2 });
			expect(second.rows.map((n) => n.title)).toEqual(["Welcome, one"]);
			expect(yield* Notifications.list(ada, { page: 3, perPage: 2 })).toMatchObject({
				rows: [],
				total: 3,
			});
		}).pipe(Effect.provide(services)),
	);

	it.effect("prunes read notifications older than olderThan, and keeps unread ones", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			yield* Notify.send(ada, new Welcome({ name: "old, read" }));
			yield* Notify.send(ada, new Welcome({ name: "old, unread" }));
			// Both are stored at the same instant: find the one to read by its title.
			const oldRead = (yield* Notifications.unread(ada)).find(
				(n) => n.title === "Welcome, old, read",
			);
			yield* Notifications.markRead(ada, oldRead!.id);
			yield* TestClock.adjust("40 days");
			yield* Notify.send(ada, new Welcome({ name: "new" }));
			const sql = yield* sqlFor(User);
			const count = () =>
				Effect.map(sql<{ n: number }>`SELECT count(*) AS n FROM notifications`, ([row]) => row!.n);
			expect(yield* count()).toBe(3);

			yield* Notifications.prune(User, { olderThan: "30 days" });
			expect(yield* count()).toBe(2);
			expect((yield* Notifications.unread(ada)).map((n) => n.title)).toEqual([
				"Welcome, new",
				"Welcome, old, unread",
			]);
		}).pipe(Effect.provide(services)),
	);

	it.effect("tells only the Recipient's topic", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			const told = yield* Stream.runCollect(
				Stream.take(yield* Bus.subscribe(topicOf(Notifications.topic(ada))), 1),
			).pipe(Effect.forkScoped);
			yield* Notify.send(bob, new Welcome({ name: "Bob" }));
			yield* Notify.send(ada, new Welcome({ name: "Ada" }));
			expect(yield* Fiber.join(told)).toEqual([""]);
			expect(topicOf(Notifications.topic(ada))).toBe(`notifications:User:${ada.id}`);
		}).pipe(Effect.scoped, Effect.provide(services)),
	);

	it.effect("drops a Notification whose row is gone by the time it runs", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const invoice = yield* Invoice.create({ number: "INV-2" });
			const queued: Array<Effect.Effect<unknown, never, any>> = [];
			yield* Notify.send(ada, new InvoicePaid({ invoice })).pipe(
				Effect.provideService(JobDispatcher, {
					dispatch: (job, envelope) =>
						Effect.sync(
							() =>
								void queued.push(runEnvelope(job.queue, [job], envelope, { id: "1", attempts: 1 })),
						),
				}),
			);
			yield* invoice.delete();
			// Dropped with a warning: the run is done, and nothing is delivered.
			expect(yield* Effect.all(queued)).toEqual(["done", "done"]);
			expect(yield* Notifications.unread(ada)).toEqual([]);
			expect(yield* (yield* MailOutbox).sent).toEqual([]);
		}).pipe(Effect.provide(services)),
	);

	it.effect("stores once and mails under one key, however often a run is tried", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const invoice = yield* Invoice.create({ number: "INV-4" });
			const runs: Array<Effect.Effect<unknown, never, any>> = [];
			yield* Notify.send(ada, new InvoicePaid({ invoice })).pipe(
				Effect.provideService(JobDispatcher, {
					dispatch: (job, envelope) =>
						Effect.sync(
							() =>
								void runs.push(runEnvelope(job.queue, [job], envelope, { id: "1", attempts: 1 })),
						),
				}),
			);
			yield* Effect.all([...runs, ...runs]);
			expect(yield* Notifications.unread(ada)).toHaveLength(1);
			const keys = (yield* (yield* MailOutbox).sent).map((m) => m.idempotencyKey);
			expect(keys).toHaveLength(2);
			expect(keys[0]).toBe(keys[1]);
		}).pipe(Effect.provide(services)),
	);

	it.effect("sends now, through every Delivery, without a queue", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const invoice = yield* Invoice.create({ number: "INV-3" });
			yield* Notify.sendNow(ada, new InvoicePaid({ invoice }));
			expect(yield* (yield* MailOutbox).sent).toHaveLength(1);
			expect(yield* Notifications.unread(ada)).toHaveLength(1);
		}).pipe(Effect.provide(Layer.mergeAll(Db, Mail.memory))),
	);

	it.effect("posts the webhook, and a run that fails is tried again under one key", () => {
		const { posted, layer } = hooks(500);
		return Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			const runs: Array<Effect.Effect<unknown, never, any>> = [];
			yield* Notify.send(ada, new Deployed({ version: "v2" })).pipe(
				Effect.provideService(JobDispatcher, {
					dispatch: (job, envelope) =>
						Effect.sync(
							() =>
								void runs.push(runEnvelope(job.queue, [job], envelope, { id: "1", attempts: 1 })),
						),
				}),
			);
			expect(runs).toHaveLength(1);
			expect(yield* runs[0]!).not.toBe("done");
			expect(yield* runs[0]!).toBe("done");
			expect(posted).toHaveLength(2);
			expect(posted[0]).toEqual({
				url: "https://hooks.test/in",
				key: expect.stringMatching(/\/webhook$/),
				auth: "Bearer hook",
				body: { text: "v2 is out", to: "ada@example.com" },
			});
			expect(posted[1]!.key).toBe(posted[0]!.key);
		}).pipe(Effect.provide(Layer.mergeAll(services, layer)));
	});

	it.effect("records what is sent in NotifyOutbox, typed by its class, under Notify.memory", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			const invoice = yield* Invoice.create({ number: "INV-5" });
			yield* Notify.send(ada, new InvoicePaid({ invoice }));
			yield* Notify.sendNow(bob, new InvoicePaid({ invoice }));
			yield* Notify.send(bob, new Welcome({ name: "Bob" }));

			const outbox = yield* NotifyOutbox;
			expect(yield* outbox.sent).toHaveLength(3);
			const paid = yield* outbox.of(InvoicePaid);
			expect(paid.map((one) => [one.to.email, one.via, one.notification.invoice.number])).toEqual([
				["ada@example.com", ["mail", "database"], "INV-5"],
				["bob@example.com", ["database"], "INV-5"],
			]);
			expect(yield* Notifications.unread(ada)).toEqual([]);
			expect(yield* (yield* MailOutbox).sent).toEqual([]);
		}).pipe(Effect.provide(Layer.mergeAll(Db, Mail.memory, Notify.memory))),
	);

	it("says when a Notification is in no Notify.job, or in two", () => {
		class Lonely extends Notification.Class<Lonely>("Lonely")(
			{},
			{ for: User, database: () => ({ title: "Hi" }) },
		) {}
		const exit = Effect.runSyncExit(
			Notify.send(new User({ id: 1, email: "", wantsMail: false }), new Lonely({})),
		);
		expect(Exit.isFailure(exit) && String(exit.cause)).toMatch(/in no Notify.job/);
		const Other = Queue.make("other");
		expect(() => Notify.job({ queue: Other, notifications: [Welcome] })).toThrow(/two Notify.jobs/);
		expect(SendNotifications.tag).toBe("Notify.notices");
	});
});
