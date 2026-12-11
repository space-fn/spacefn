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
import { Notification } from "../src/notifications/index.ts";
import { NotificationRecorder, type SentNotification } from "../src/notifications/recorder.ts";
import { queuedNotificationJobs } from "../src/notifications/send.ts";
import { topic as notificationsTopic } from "../src/notifications/topic.ts";
import { Bus, topicOf } from "../src/services/bus.ts";
import { Mailable, MailOutbox, MailDriver } from "../src/services/mail/index.ts";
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
	{ id: Model.Id, email: Schema.String, wantsMail: Model.Bool },
	{ table: "users", db: AppDb },
) {}

class Invoice extends Model.Class<Invoice>("Invoice")(
	{ id: Model.Id, number: Schema.String },
	{ table: "invoices", db: AppDb },
) {}

const Notices = Queue.make("notices");

class InvoicePaidMail extends Mailable.Class<InvoicePaidMail>("InvoicePaidMail")(
	{ number: Schema.String },
	{ subject: (mail) => `Invoice ${mail.number} paid`, view: (h, mail) => h.p(mail.number) },
) {}

class InvoicePaid extends Notification.Class<InvoicePaid>("InvoicePaid")(
	{ invoice: Model.ref(Invoice) },
	{
		recipient: User,
		queue: Notices,
		deliveries: (_, to) => (to.wantsMail ? ["mail", "database"] : ["database"]),
		mail: (n) => new InvoicePaidMail({ number: n.invoice.number }),
		database: (n) => ({
			title: `Invoice ${n.invoice.number} paid`,
			href: `/invoices/${n.invoice.id}`,
		}),
	},
) {}

class Welcome extends Notification.Class<Welcome>("Welcome")(
	{ name: Schema.String },
	{ recipient: User, queue: Notices, database: (n) => ({ title: `Welcome, ${n.name}` }) },
) {}

class Deployed extends Notification.Class<Deployed>("Deployed")(
	{ version: Schema.String },
	{
		recipient: User,
		queue: Notices,
		webhook: (n, to) => ({
			url: Config.Redacted("HOOK_URL"),
			body: { text: `${n.version} is out`, to: to.email },
			headers: { authorization: "Bearer hook" },
		}),
	},
) {}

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
const notices = Notices.layer.pipe(Layer.provide(Queue.memory));
const services = Layer.mergeAll(Db, MailDriver.memory, Bus.memory, inline, notices);

describe("Notification", () => {
	it.effect("queues one run per Delivery via picks, and each delivers once", () =>
		Effect.gen(function* () {
			ran.length = 0;
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			const invoice = yield* Invoice.create({ number: "INV-1" });

			yield* Notification.queue(new InvoicePaid({ invoice }), { to: ada });
			yield* Notification.queue(new InvoicePaid({ invoice }), { to: bob });
			expect(ran).toEqual(["mail", "database", "database"]);

			const sent = yield* (yield* MailOutbox).sent;
			expect(sent.map((m) => [m.to, m.subject])).toEqual([
				[["ada@example.com"], "Invoice INV-1 paid"],
			]);
			expect(sent[0]!.idempotencyKey).toMatch(/\/mail$/);

			const bell = yield* Notification.unread(ada);
			expect(bell).toMatchObject([
				{
					type: "InvoicePaid",
					title: "Invoice INV-1 paid",
					href: `/invoices/${invoice.id}`,
					read: false,
				},
			]);
			expect(typeof bell[0]!.at).toBe("number");
			expect(yield* Notification.unread(bob)).toHaveLength(1);
		}).pipe(Effect.provide(services)),
	);

	it.effect("marks a Recipient's notifications read, and not another's", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			yield* Notification.queue(new Welcome({ name: "Ada" }), { to: ada });
			yield* Notification.queue(new Welcome({ name: "again" }), { to: ada });
			yield* Notification.queue(new Welcome({ name: "Bob" }), { to: bob });
			const [first] = yield* Notification.unread(ada);

			yield* Notification.markRead(bob, first!.id);
			expect(yield* Notification.unread(ada)).toHaveLength(2);
			yield* Notification.markRead(ada, first!.id);
			expect(yield* Notification.unread(ada)).toHaveLength(1);
			yield* Notification.markAllRead(ada);
			expect(yield* Notification.unread(ada)).toEqual([]);
			expect(yield* Notification.unread(bob)).toHaveLength(1);
		}).pipe(Effect.provide(services)),
	);

	it.effect("lists a Recipient's notifications a page at a time, newest first, read or not", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			for (const name of ["one", "two", "three"]) {
				yield* Notification.queue(new Welcome({ name }), { to: ada });
				yield* TestClock.adjust("1 minute");
			}
			yield* Notification.queue(new Welcome({ name: "Bob" }), { to: bob });
			yield* Notification.markAllRead(ada);

			const first = yield* Notification.list(ada, { page: 1, perPage: 2 });
			expect(first).toMatchObject({ total: 3, page: 1, perPage: 2, pages: 2 });
			expect(first.rows.map((n) => [n.title, n.read])).toEqual([
				["Welcome, three", true],
				["Welcome, two", true],
			]);
			expect(first.rows[0]).toMatchObject({ type: "Welcome", at: 120_000 });
			const second = yield* Notification.list(ada, { page: 2, perPage: 2 });
			expect(second.rows.map((n) => n.title)).toEqual(["Welcome, one"]);
			expect(yield* Notification.list(ada, { page: 3, perPage: 2 })).toMatchObject({
				rows: [],
				total: 3,
			});
		}).pipe(Effect.provide(services)),
	);

	it.effect("prunes read notifications older than olderThan, and keeps unread ones", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			yield* Notification.queue(new Welcome({ name: "old, read" }), { to: ada });
			yield* Notification.queue(new Welcome({ name: "old, unread" }), { to: ada });
			// Both are stored at the same instant: find the one to read by its title.
			const oldRead = (yield* Notification.unread(ada)).find(
				(n) => n.title === "Welcome, old, read",
			);
			yield* Notification.markRead(ada, oldRead!.id);
			yield* TestClock.adjust("40 days");
			yield* Notification.queue(new Welcome({ name: "new" }), { to: ada });
			const sql = yield* sqlFor(User);
			const count = () =>
				Effect.map(sql<{ n: number }>`SELECT count(*) AS n FROM notifications`, ([row]) => row!.n);
			expect(yield* count()).toBe(3);

			yield* Notification.prune(User, { olderThan: "30 days" });
			expect(yield* count()).toBe(2);
			expect((yield* Notification.unread(ada)).map((n) => n.title)).toEqual([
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
				Stream.take(yield* Bus.subscribe(topicOf(notificationsTopic(ada))), 1),
			).pipe(Effect.forkScoped);
			yield* Notification.queue(new Welcome({ name: "Bob" }), { to: bob });
			yield* Notification.queue(new Welcome({ name: "Ada" }), { to: ada });
			expect(yield* Fiber.join(told)).toEqual([""]);
			expect(topicOf(notificationsTopic(ada))).toBe(`notifications:User:${ada.id}`);
		}).pipe(Effect.scoped, Effect.provide(services)),
	);

	it.effect("drops a Notification whose row is gone by the time it runs", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const invoice = yield* Invoice.create({ number: "INV-2" });
			const queued: Array<Effect.Effect<unknown, never, any>> = [];
			yield* Notification.queue(new InvoicePaid({ invoice }), { to: ada }).pipe(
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
			expect(yield* Notification.unread(ada)).toEqual([]);
			expect(yield* (yield* MailOutbox).sent).toEqual([]);
		}).pipe(Effect.provide(services)),
	);

	it.effect("stores once and mails under one key, however often a run is tried", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const invoice = yield* Invoice.create({ number: "INV-4" });
			const runs: Array<Effect.Effect<unknown, never, any>> = [];
			yield* Notification.queue(new InvoicePaid({ invoice }), { to: ada }).pipe(
				Effect.provideService(JobDispatcher, {
					dispatch: (job, envelope) =>
						Effect.sync(
							() =>
								void runs.push(runEnvelope(job.queue, [job], envelope, { id: "1", attempts: 1 })),
						),
				}),
			);
			yield* Effect.all([...runs, ...runs]);
			expect(yield* Notification.unread(ada)).toHaveLength(1);
			const keys = (yield* (yield* MailOutbox).sent).map((m) => m.idempotencyKey);
			expect(keys).toHaveLength(2);
			expect(keys[0]).toBe(keys[1]);
		}).pipe(Effect.provide(services)),
	);

	it.effect("sends now, through every Delivery, without a queue", () =>
		Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const invoice = yield* Invoice.create({ number: "INV-3" });
			yield* Notification.send(new InvoicePaid({ invoice }), { to: ada });
			expect(yield* (yield* MailOutbox).sent).toHaveLength(1);
			expect(yield* Notification.unread(ada)).toHaveLength(1);
		}).pipe(Effect.provide(Layer.mergeAll(Db, MailDriver.memory))),
	);

	it.effect("posts the webhook, and a run that fails is tried again under one key", () => {
		const { posted, layer } = hooks(500);
		return Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
			const runs: Array<Effect.Effect<unknown, never, any>> = [];
			yield* Notification.queue(new Deployed({ version: "v2" }), { to: ada }).pipe(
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

	it.effect("tells the recorder what is sent and queued, with the Deliveries picked", () => {
		const recorded: SentNotification[] = [];
		return Effect.gen(function* () {
			const ada = yield* User.create({ email: "ada@example.com", wantsMail: true });
			const bob = yield* User.create({ email: "bob@example.com", wantsMail: false });
			const invoice = yield* Invoice.create({ number: "INV-5" });
			yield* Notification.queue(new InvoicePaid({ invoice }), { to: ada });
			yield* Notification.send(new InvoicePaid({ invoice }), { to: bob });
			yield* Notification.queue(new Welcome({ name: "Bob" }), { to: bob });
			expect(recorded.map((one) => [one.notification.constructor.name, one.deliveries])).toEqual([
				["InvoicePaid", ["mail", "database"]],
				["InvoicePaid", ["database"]],
				["Welcome", ["database"]],
			]);
		}).pipe(
			Effect.provide(services),
			Effect.provideService(NotificationRecorder, (sent) => void recorded.push(sent)),
		);
	});

	it.effect(
		"queues through the queue's built Job, and a class without { queue } can't be queued",
		() =>
			Effect.gen(function* () {
				class Lonely extends Notification.Class<Lonely>("Lonely")(
					{},
					{ recipient: User, database: () => ({ title: "Hi" }) },
				) {}
				const ada = yield* User.create({ email: "ada@example.com", wantsMail: false });
				// @ts-expect-error -- Lonely's class has no { queue }.
				expect(() => Notification.queue(new Lonely({}), { to: ada })).toBeTypeOf("function");
				const lonely = new Lonely({}) as unknown as Welcome;
				const exit = yield* Effect.exit(Notification.queue(lonely, { to: ada }));
				expect(Exit.isFailure(exit) && String(exit.cause)).toMatch(/Lonely names no queue/);

				const jobs = queuedNotificationJobs();
				expect(jobs.map((job) => job.tag)).toContain("Notification:notices");
				const queued: unknown[] = [];
				yield* Notification.queue(new Welcome({ name: "Ada" }), { to: ada }).pipe(
					Effect.provideService(JobDispatcher, {
						dispatch: (_job, envelope) => Effect.sync(() => void queued.push(envelope)),
					}),
				);
				expect(queued).toHaveLength(1);
				expect(yield* runEnvelope("notices", jobs, queued[0], { id: "1", attempts: 1 })).toBe(
					"done",
				);
				expect((yield* Notification.unread(ada)).map((n) => n.title)).toEqual(["Welcome, Ada"]);
			}).pipe(Effect.provide(services)),
	);
});
