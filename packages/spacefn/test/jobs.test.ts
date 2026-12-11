import { describe, expect, it } from "@effect/vitest";
import { Cause, Context, Duration, Effect, Exit, Fiber, Layer, Option, Ref, Schema } from "effect";
import { TestClock } from "effect/testing";

import { ref } from "../src/db/model/ref.ts";
import * as Event from "../src/jobs/event.ts";
import { EventListeners, listenersByEvent, ListenerError } from "../src/jobs/event.ts";
import * as Job from "../src/jobs/job.ts";
import {
	consumeBatch,
	JobDispatcher,
	jobsByQueue,
	queueConcurrency,
	runEnvelope,
	type Delivery,
} from "../src/jobs/job.ts";
import {
	cloudflareCron,
	cronMatches,
	runSchedule,
	runScheduleOnce,
	Schedule,
	scheduleCrons,
	toUtc,
} from "../src/jobs/schedule.ts";
import { Lock } from "../src/services/lock.ts";
import { Queue, QueueError, QueueInbox } from "../src/services/queue.ts";
import { RateLimitStore, RateLimitStoreError } from "../src/services/rate-limit.ts";

class Log extends Context.Service<Log, Ref.Ref<string[]>>()("test/Log") {}
const withLog = Layer.effect(Log, Ref.make<string[]>([]));
const note = (line: string) =>
	Effect.gen(function* () {
		yield* Ref.update(yield* Log, (lines) => [...lines, line]);
	});
const lines = Effect.gen(function* () {
	return yield* Ref.get(yield* Log);
});

const Emails = Queue.make("emails");
const queues = Emails.layer.pipe(Layer.provideMerge(Queue.memory));

/** A Model as `Model.ref` sees it: rows by id, in memory. */
class User {
	static readonly primaryKey = "id";
	static readonly fields = { id: Schema.Number, name: Schema.String };
	static rows = new Map<number, User>([[1, new User(1, "Ada")]]);
	static find(id: number) {
		return Effect.succeed(Option.fromUndefinedOr(User.rows.get(id)));
	}
	readonly id: number;
	readonly name: string;
	constructor(id: number, name: string) {
		this.id = id;
		this.name = name;
	}
}

class Greet extends Job.Class<Greet>("Greet")(
	{ user: ref(User), greeting: Schema.String },
	{ queue: Emails, tries: 3, backoff: ["10 seconds", "1 minute"] },
	({ user, greeting }, run) => note(`${greeting} ${user.name} #${run.attempts}`),
) {}

class Flaky extends Job.Class<Flaky>("Flaky")({}, { queue: Emails, tries: 2 }, () =>
	Effect.fail("smtp down"),
) {}

const run = (body: unknown, attempts = 1) =>
	runEnvelope("emails", [Greet, Flaky], body, { id: "m1", attempts });

/** What dispatching sends, read back from the memory queue. */
const sent = Effect.gen(function* () {
	return (yield* (yield* QueueInbox).messages).map((message) => message.body);
});

const Sync = Queue.make("sync");
const shops: string[] = [];
let shopFails = false;
class SyncShop extends Job.Class<SyncShop>("SyncShop")(
	{ shopId: Schema.String },
	{ queue: Sync, tries: 2, unique: { key: ({ shopId }) => shopId, ttl: "10 minutes" } },
	({ shopId }) =>
		shopFails ? Effect.fail("shop down") : Effect.sync(() => void shops.push(shopId)),
) {}
/** What SyncLate runs while it runs: a dispatch of itself, set by its test. */
let duringLate: Effect.Effect<boolean, unknown, any> = Effect.succeed(false);
class SyncLate extends Job.Class<SyncLate>("SyncLate")(
	{ shopId: Schema.String },
	{ queue: Sync, unique: { key: ({ shopId }) => shopId, ttl: "1 minute", until: "started" } },
	({ shopId }) =>
		Effect.gen(function* () {
			// Freed as it starts: a dispatch from inside the run is sent.
			shops.push(`${shopId} again ${yield* duringLate}`);
		}),
) {}
const uniqueServices = Layer.mergeAll(
	Sync.layer.pipe(Layer.provideMerge(Queue.memory)),
	Lock.memory,
);
/** Runs the last message sent to the sync queue, as its consumer would. */
const runLast = (attempts = 1) =>
	Effect.gen(function* () {
		const body = (yield* sent).at(-1);
		return yield* runEnvelope("sync", [SyncShop, SyncLate], body, { id: "m", attempts });
	});

describe("Unique jobs", () => {
	it.effect("drop a second dispatch with the same key until the first is done", () =>
		Effect.gen(function* () {
			shops.length = 0;
			shopFails = false;
			expect(yield* SyncShop.dispatch({ shopId: "a" })).toBe(true);
			expect(yield* SyncShop.dispatch({ shopId: "a" })).toBe(false);
			expect(yield* SyncShop.dispatch({ shopId: "b" })).toBe(true);
			expect((yield* sent).length).toBe(2);
			// b ran; a is still held.
			expect(yield* runLast()).toBe("done");
			expect(yield* SyncShop.dispatch({ shopId: "a" })).toBe(false);
			expect(yield* SyncShop.dispatch({ shopId: "b" })).toBe(true);
			expect(shops).toEqual(["b"]);
		}).pipe(Effect.provide(uniqueServices)),
	);

	it.effect(
		"keep the Lock between tries, free it when given up, and always once `for` passes",
		() =>
			Effect.gen(function* () {
				shopFails = true;
				expect(yield* SyncShop.dispatch({ shopId: "c" })).toBe(true);
				expect(yield* runLast(1)).toEqual({ retryIn: undefined });
				expect(yield* SyncShop.dispatch({ shopId: "c" })).toBe(false);
				expect(yield* runLast(2)).toBe("failed");
				expect(yield* SyncShop.dispatch({ shopId: "c" })).toBe(true);
				// Never run: held until its 10 minutes pass.
				expect(yield* SyncShop.dispatch({ shopId: "c" })).toBe(false);
				yield* TestClock.adjust("10 minutes");
				expect(yield* SyncShop.dispatch({ shopId: "c" })).toBe(true);
				shopFails = false;
			}).pipe(Effect.provide(uniqueServices)),
	);

	it.effect('free the Lock as the Job starts with `until: "started"`', () =>
		Effect.gen(function* () {
			shops.length = 0;
			duringLate = SyncLate.dispatch({ shopId: "d" });
			expect(yield* SyncLate.dispatch({ shopId: "d" })).toBe(true);
			expect(yield* SyncLate.dispatch({ shopId: "d" })).toBe(false);
			expect(yield* runLast()).toBe("done");
			expect(shops).toEqual(["d again true"]);
		}).pipe(Effect.provide(uniqueServices)),
	);

	it("need a time above zero", () => {
		expect(() =>
			Job.Class("Bad")(
				{},
				{ queue: Sync, unique: { key: () => "k", ttl: "0 seconds" } },
				() => Effect.void,
			),
		).toThrow(/unique.ttl/);
	});
});

const Steps = Queue.make("steps");
const Billing = Queue.make("billing");
const steps: string[] = [];
let failStep = "";
const step = (name: string) =>
	name === failStep ? Effect.fail(`${name} broke`) : Effect.sync(() => void steps.push(name));
class Pack extends Job.Class<Pack>("Pack")(
	{ order: Schema.Number },
	{ queue: Steps },
	({ order }) => step(`pack ${order}`),
) {}
class Bill extends Job.Class<Bill>("Bill")(
	{ order: Schema.Number },
	{ queue: Billing, tries: 1 },
	({ order }) => step(`bill ${order}`),
) {}
class Refund extends Job.Class<Refund>("Refund")(
	{ order: Schema.Number },
	{ queue: Steps },
	({ order }) => step(`refund ${order}`),
) {}
const chainServices = Layer.mergeAll(Steps.layer, Billing.layer).pipe(
	Layer.provideMerge(Queue.memory),
);
/** Runs every message sent so far, oldest first, as each queue's consumer would; once each. */
const runQueued = Effect.gen(function* () {
	const inbox = yield* QueueInbox;
	const outcomes: unknown[] = [];
	for (const queue of ["steps", "billing"])
		for (const body of yield* inbox.take(queue))
			outcomes.push(
				yield* runEnvelope(queue, [Pack, Bill, Refund], body, { id: "c", attempts: 1 }),
			);
	return outcomes;
});

describe("Chains", () => {
	it.effect("queue each Job on its own queue once the one before it succeeds", () =>
		Effect.gen(function* () {
			steps.length = 0;
			failStep = "";
			yield* Job.chain([new Pack({ order: 1 }), new Bill({ order: 1 }), new Pack({ order: 2 })], {
				catch: new Refund({ order: 1 }),
			});
			// Only the first is queued now.
			expect((yield* sent).map((body: any) => body.job)).toEqual(["Pack"]);
			expect(yield* runQueued).toEqual(["done", "done"]);
			expect(yield* runQueued).toEqual(["done"]);
			expect(steps).toEqual(["pack 1", "bill 1", "pack 2"]);
			expect(yield* runQueued).toEqual([]);
		}).pipe(Effect.provide(chainServices)),
	);

	it.effect("stop at a Job given up, and queue `catch`", () =>
		Effect.gen(function* () {
			steps.length = 0;
			failStep = "bill 3";
			yield* Job.chain([new Pack({ order: 3 }), new Bill({ order: 3 }), new Pack({ order: 4 })], {
				catch: new Refund({ order: 3 }),
			});
			// Pack, then Bill, which is given up.
			expect(yield* runQueued).toEqual(["done", "failed"]);
			const failed = (yield* (yield* QueueInbox).take("billing-failed")) as any[];
			expect(failed[0].job).toBe("Bill");
			expect(yield* runQueued).toEqual(["done"]);
			expect(steps).toEqual(["pack 3", "refund 3"]);
			expect(yield* runQueued).toEqual([]);
			failStep = "";
		}).pipe(Effect.provide(chainServices)),
	);

	it.effect("run the Job again when the next can't be queued", () =>
		Effect.gen(function* () {
			steps.length = 0;
			yield* Job.chain([new Pack({ order: 5 }), new Bill({ order: 5 })]);
			const [body] = yield* (yield* QueueInbox).take("steps");
			const outcome = yield* runEnvelope("steps", [Pack], body, { id: "c", attempts: 1 }).pipe(
				Effect.provideService(Queue, {
					send: (queue) => Effect.fail(new QueueError({ queue, message: "down" })),
				}),
			);
			expect(outcome).toEqual({ retryIn: undefined });
		}).pipe(Effect.provide(chainServices)),
	);

	it("refuse a Unique job", () => {
		expect(() => Job.chain([new Pack({ order: 6 }), new SyncShop({ shopId: "a" })])).toThrow(
			"SyncShop is a Unique job",
		);
	});
});

describe("Job", () => {
	it.effect(
		"queues the payload with each row as its key, and runs it with the row found again",
		() =>
			Effect.gen(function* () {
				yield* Greet.dispatch({ user: new User(1, "Ada"), greeting: "Hi" });
				const [envelope] = yield* sent;
				expect(envelope).toEqual({
					job: "Greet",
					payload: { user: 1, greeting: "Hi" },
					tries: 3,
					backoff: [10_000, 60_000],
					timeout: 60_000,
				});
				expect(yield* run(envelope)).toBe("done");
				expect(yield* lines).toEqual(["Hi Ada #1"]);
			}).pipe(Effect.provide(Layer.mergeAll(withLog, queues))),
	);

	it.effect("drops the Job when its row is gone", () =>
		Effect.gen(function* () {
			const envelope = {
				job: "Greet",
				payload: { user: 2, greeting: "Hi" },
				tries: 3,
				backoff: [],
			};
			expect(yield* run(envelope)).toBe("dropped");
			expect(yield* lines).toEqual([]);
		}).pipe(Effect.provide(withLog)),
	);

	it.effect("retries with the backoff for each attempt, the last repeated, then gives up", () =>
		Effect.gen(function* () {
			const envelope = { job: "Flaky", payload: {}, tries: 4, backoff: [1000, 5000] };
			expect(yield* run(envelope, 1)).toEqual({ retryIn: 1000 });
			expect(yield* run(envelope, 2)).toEqual({ retryIn: 5000 });
			expect(yield* run(envelope, 3)).toEqual({ retryIn: 5000 });
			expect(yield* (yield* QueueInbox).messages).toEqual([]);
			expect(yield* run(envelope, 4)).toBe("failed");
			expect(yield* run({ ...envelope, backoff: [] }, 1)).toEqual({ retryIn: undefined });
			// Given up, it is kept on the failed queue with why.
			const [kept] = yield* (yield* QueueInbox).messages;
			expect(kept?.queue).toBe("emails-failed");
			expect(kept?.body).toMatchObject({
				...envelope,
				failed: { attempts: 4, why: "failed", error: expect.stringContaining("smtp down") },
			});
		}).pipe(Effect.provide(queues)),
	);

	it.effect("gives up a Job delivered more often than its tries, without running it", () =>
		Effect.gen(function* () {
			// Its runs never finished (the process died each time), so none counted as a failure.
			const envelope = {
				job: "Greet",
				payload: { user: 1, greeting: "Hi" },
				tries: 3,
				backoff: [],
			};
			expect(yield* run(envelope, 4)).toBe("failed");
			expect(yield* lines).toEqual([]);
			const [kept] = yield* (yield* QueueInbox).messages;
			expect(kept?.body).toMatchObject({ failed: { why: "never finished in 3 runs" } });
		}).pipe(Effect.provide(Layer.mergeAll(withLog, queues))),
	);

	it.effect(
		"keeps a payload that doesn't fit the fields on the failed queue, on its first run",
		() =>
			Effect.gen(function* () {
				// As a deploy that changed the Job's fields leaves the messages queued before it.
				const envelope = { job: "Greet", payload: { user: 1, hello: "Hi" }, tries: 3, backoff: [] };
				expect(yield* run(envelope, 1)).toBe("failed");
				expect(yield* lines).toEqual([]);
				const [kept] = yield* (yield* QueueInbox).messages;
				expect(kept?.queue).toBe("emails-failed");
				expect(kept?.body).toMatchObject({
					payload: { user: 1, hello: "Hi" },
					failed: {
						attempts: 1,
						why: "has a payload that doesn't fit its fields",
						error: expect.stringContaining("greeting"),
					},
				});
			}).pipe(Effect.provide(Layer.mergeAll(withLog, queues))),
	);

	it.effect("leaves a given-up Job on its queue when it can't be moved", () => {
		const down = Layer.succeed(Queue, {
			send: (queue) => Effect.fail(new QueueError({ queue, message: "queue down" })),
		});
		const envelope = { job: "Flaky", payload: {}, tries: 1, backoff: [2000] };
		return Effect.gen(function* () {
			expect(yield* run(envelope, 1).pipe(Effect.provide(down))).toEqual({ retryIn: 2000 });
			// And with no Queue at all.
			expect(yield* run(envelope, 1)).toEqual({ retryIn: 2000 });
		});
	});

	it.effect("interrupts a run longer than the Job's timeout, as a failed run", () =>
		Effect.gen(function* () {
			const Slow = Job.Class("Slow")({}, { queue: Emails, timeout: "5 seconds" }, () =>
				Effect.sleep("1 hour").pipe(Effect.onInterrupt(() => note("interrupted"))),
			);
			yield* Slow.dispatch({});
			const [envelope] = yield* sent;
			expect(envelope).toMatchObject({ timeout: 5000 });
			const slow = (body: unknown, attempts: number, limit?: number) =>
				runEnvelope("emails", [Slow], body, { id: "m1", attempts }, limit);
			const first = yield* Effect.forkChild(slow(envelope, 1));
			yield* TestClock.adjust("5 seconds");
			expect(yield* Fiber.join(first)).toEqual({ retryIn: undefined });
			expect(yield* lines).toEqual(["interrupted"]);
			// The Platform's own limit, where it is sooner.
			const capped = yield* Effect.forkChild(slow(envelope, 3, 2000));
			yield* TestClock.adjust("2 seconds");
			expect(yield* Fiber.join(capped)).toBe("failed");
			expect((yield* sent)[1]).toMatchObject({ failed: { why: "ran longer than 2s" } });
			// A message from before Jobs had a timeout gets the default.
			const { timeout: _, ...old } = envelope as { timeout: number };
			const legacy = yield* Effect.forkChild(slow(old, 1));
			yield* TestClock.adjust("59 seconds");
			expect(legacy.pollUnsafe()).toBeUndefined();
			yield* TestClock.adjust("1 second");
			expect(yield* Fiber.join(legacy)).toEqual({ retryIn: undefined });
		}).pipe(Effect.provide(Layer.mergeAll(withLog, queues))),
	);

	it.effect("takes delay, tries and backoff per dispatch", () =>
		Effect.gen(function* () {
			yield* Flaky.dispatch({}, { delay: "5 minutes", tries: 7, backoff: "30 seconds" });
			const [message] = yield* (yield* QueueInbox).messages;
			expect(message?.body).toMatchObject({ job: "Flaky", tries: 7, backoff: [30_000] });
			expect(message?.delay).toBe("5 minutes");
		}).pipe(Effect.provide(queues)),
	);

	it.effect("delays a Job again until it is due, where the Platform holds it for less", () => {
		const sends: { body: any; delay: unknown }[] = [];
		// As SQS: 15 minutes at most.
		const short = Layer.succeed(Queue, {
			maxDelay: 900_000,
			send: (_queue, body, options) =>
				Effect.sync(() => void sends.push({ body, delay: options?.delay })),
		});
		return Effect.gen(function* () {
			yield* Greet.dispatch({ user: new User(1, "Ada"), greeting: "Hi" }, { delay: "40 minutes" });
			expect(sends[0]?.delay).toEqual(Duration.minutes(15));
			expect(sends[0]?.body.due).toBe(40 * 60_000);
			// Delivered after 15 minutes: not run, sent again for another 15.
			yield* TestClock.adjust("15 minutes");
			expect(yield* run(sends[0]?.body)).toBe("postponed");
			expect(sends[1]).toEqual({ body: sends[0]?.body, delay: Duration.minutes(15) });
			// The last stretch is what is left, then it runs.
			yield* TestClock.adjust("15 minutes");
			expect(yield* run(sends[1]?.body)).toBe("postponed");
			expect(sends[2]?.delay).toEqual(Duration.minutes(10));
			yield* TestClock.adjust("10 minutes");
			expect(yield* run(sends[2]?.body)).toBe("done");
			expect(yield* lines).toEqual(["Hi Ada #1"]);
			// A delay the Platform holds is sent as it is.
			yield* Greet.dispatch({ user: new User(1, "Ada"), greeting: "Hi" }, { delay: "5 minutes" });
			expect(sends[3]).toMatchObject({ delay: "5 minutes" });
			expect(sends[3]?.body.due).toBeUndefined();
		}).pipe(Effect.provide(Emails.layer.pipe(Layer.provideMerge(short))), Effect.provide(withLog));
	});

	it.effect("drops what isn't a Job, and retries a Job this App doesn't run", () =>
		Effect.gen(function* () {
			expect(yield* run({ nope: true })).toBe("dropped");
			expect(yield* run({ job: "Other", payload: {}, tries: 2, backoff: [] })).toEqual({
				retryIn: undefined,
			});
		}),
	);

	it.effect("sends through a JobDispatcher when one is provided", () =>
		Effect.gen(function* () {
			const seen: string[] = [];
			yield* Greet.dispatch({ user: new User(1, "Ada"), greeting: "Yo" }).pipe(
				Effect.provideService(JobDispatcher, {
					dispatch: (job, envelope) =>
						Effect.sync(() => void seen.push(`${job.tag} ${JSON.stringify(envelope.payload)}`)),
				}),
			);
			expect(seen).toEqual(['Greet {"user":1,"greeting":"Yo"}']);
		}).pipe(Effect.provide(queues)),
	);

	it.effect("settles each delivery of a batch", () =>
		Effect.gen(function* () {
			const settled: string[] = [];
			const delivery = (id: string, body: unknown): Delivery => ({
				id,
				body,
				attempts: 1,
				ack: Effect.sync(() => void settled.push(`ack ${id}`)),
				retry: (delay) =>
					Effect.sync(
						() => void settled.push(`retry ${id}${delay ? ` ${Duration.toSeconds(delay)}s` : ""}`),
					),
			});
			yield* consumeBatch(
				"emails",
				[Greet, Flaky],
				[
					delivery("1", {
						job: "Greet",
						payload: { user: 1, greeting: "Hi" },
						tries: 3,
						backoff: [],
					}),
					delivery("2", { job: "Flaky", payload: {}, tries: 3, backoff: [30_000] }),
					delivery("3", { nope: true }),
				],
			);
			expect(settled).toEqual(["ack 1", "retry 2 30s", "ack 3"]);
		}).pipe(Effect.provide(withLog)),
	);

	it.effect("runs up to the queue's concurrency of a batch at once", () =>
		Effect.gen(function* () {
			let running = 0;
			let most = 0;
			const Resize = Queue.make("resize", { concurrency: 2 });
			class Thumb extends Job.Class<Thumb>("Thumb")({}, { queue: Resize }, () =>
				Effect.gen(function* () {
					most = Math.max(most, ++running);
					yield* Effect.yieldNow;
					yield* Effect.yieldNow;
					running--;
				}),
			) {}
			const delivery = (id: string): Delivery => ({
				id,
				body: { job: "Thumb", payload: {}, tries: 1, backoff: [] },
				attempts: 1,
				ack: Effect.void,
				retry: () => Effect.void,
			});
			const batch = ["1", "2", "3", "4", "5"].map(delivery);
			expect(queueConcurrency([Thumb])).toBe(2);
			yield* consumeBatch("resize", [Thumb], batch, undefined, undefined, 2);
			expect(most).toBe(2);
			most = 0;
			yield* consumeBatch("resize", [Thumb], batch);
			expect(most).toBe(1);
		}),
	);

	it("takes a concurrency of at least 1", () => {
		expect(() => Queue.make("zero", { concurrency: 0 })).toThrow(/at least 1, got 0/);
		expect(() => Queue.make("half", { concurrency: 1.5 })).toThrow(/whole number/);
	});

	it("refuses a queue named as another queue's failed queue", () => {
		expect(() => Queue.make("emails-failed")).toThrow(/given-up Jobs of the queue "emails"/);
		expect(Queue.make("failed-emails")).toBeDefined();
	});

	it("groups Jobs by their queue, and checks tries", () => {
		expect([...jobsByQueue([Greet, Flaky]).entries()]).toEqual([["emails", [Greet, Flaky]]]);
		expect(() => Job.Class("Bad")({}, { queue: Emails, tries: 0 }, () => Effect.void)).toThrow(
			/tries/,
		);
		expect(() =>
			Job.Class("Bad")({}, { queue: Emails, timeout: "0 millis" }, () => Effect.void),
		).toThrow(/timeout/);
	});
});

class Signup extends Event.Class<Signup>("Signup")({ user: ref(User) }) {}

describe("Event", () => {
	const listening = (listeners: Parameters<typeof Signup.listen>[0]) =>
		Layer.succeed(EventListeners, listenersByEvent([Signup.listen(listeners)]));

	it.effect("runs inline listeners in order and queues Job listeners", () =>
		Effect.gen(function* () {
			const Welcome = Job.Class("Welcome")(
				{ user: ref(User) },
				{ queue: Emails },
				() => Effect.void,
			);
			yield* Signup.dispatch({ user: new User(1, "Ada") }).pipe(
				Effect.provide(
					listening([
						note("first"),
						Welcome,
						(event: { readonly user: User }) => note(`hello ${event.user.name}`),
					]),
				),
			);
			expect(yield* lines).toEqual(["first", "hello Ada"]);
			expect(yield* sent).toEqual([
				{ job: "Welcome", payload: { user: 1 }, tries: 3, backoff: [], timeout: 60_000 },
			]);
		}).pipe(Effect.provide(Layer.mergeAll(withLog, queues))),
	);

	it.effect("runs every listener, then fails with the failures", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(
				Signup.dispatch({ user: new User(1, "Ada") }).pipe(
					Effect.provide(listening([Effect.fail("boom"), note("after")])),
				),
			);
			expect(yield* lines).toEqual(["after"]);
			expect(Exit.isFailure(exit) && exit.cause.toString()).toContain("ListenerError");
			const error = Exit.isFailure(exit) ? Exit.findErrorOption(exit) : Option.none();
			expect(Option.getOrUndefined(error)).toBeInstanceOf(ListenerError);
		}).pipe(Effect.provide(withLog)),
	);

	it.effect("does nothing without listeners", () => Signup.dispatch({ user: new User(1, "Ada") }));

	it.effect("dies on a payload that doesn't fit the fields, before any listener runs", () =>
		Effect.gen(function* () {
			const Counted = Event.Class("Counted")({ count: Schema.Number });
			const heard = Layer.succeed(
				EventListeners,
				listenersByEvent([Counted.listen([note("heard")])]),
			);
			const exit = yield* Effect.exit(
				Counted.dispatch({ count: "three" } as never).pipe(Effect.provide(heard)),
			);
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
			expect(String(Exit.isFailure(exit) && Cause.squash(exit.cause))).toContain(
				"Event Counted: the payload doesn't fit its fields",
			);
			expect(yield* lines).toEqual([]);
			yield* Counted.dispatch({ count: 3 }).pipe(Effect.provide(heard));
			expect(yield* lines).toEqual(["heard"]);
		}).pipe(Effect.provide(withLog)),
	);
});

describe("Schedule", () => {
	it.effect("runs only the tasks of the cron that fired, and all of them", () =>
		Effect.gen(function* () {
			const tasks = [
				Schedule.dailyAt("03:00").run(note("a")),
				Schedule.cron(" 0  3 * * * ").run(note("b")),
				Schedule.everyFiveMinutes().run(note("c")),
			];
			yield* runSchedule(tasks, "0 3 * * *");
			expect([...(yield* lines)].sort()).toEqual(["a", "b"]);
		}).pipe(Effect.provide(withLog)),
	);

	it.effect("runs a trigger delivered twice once, and a trigger it can't claim anyway", () =>
		Effect.gen(function* () {
			const tasks = [Schedule.dailyAt("03:00").run(note("ran"))];
			const at = (day: number) => new Date(Date.UTC(2026, 10, day, 3));
			const once = (day: number) => runScheduleOnce(tasks, "0 3 * * *", at(day));
			const counted = Effect.provide(
				Effect.all([once(18), once(18), once(19)]),
				RateLimitStore.memory,
			);
			yield* counted;
			expect(yield* lines).toEqual(["ran", "ran"]);
			// No RateLimitStore, and one that is down: run, since twice is better than never.
			yield* once(18);
			const down = Layer.succeed(RateLimitStore, {
				hit: (key) => Effect.fail(new RateLimitStoreError({ key })),
			});
			yield* Effect.provide(Effect.all([once(18), once(18)]), down);
			expect(yield* lines).toHaveLength(5);
		}).pipe(Effect.provide(withLog)),
	);

	it.effect("finishes the other tasks when one fails, then fails the run", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(
				runSchedule(
					[
						Schedule.everyMinute().run(Effect.fail("boom"), { name: "broken" }),
						Schedule.everyMinute().run(note("ok")),
					],
					"* * * * *",
				),
			);
			expect(String(exit)).toContain("Scheduled tasks failed: broken");
			expect(yield* lines).toEqual(["ok"]);
		}).pipe(Effect.provide(withLog)),
	);

	it.effect("dispatches a Job, named after it", () =>
		Effect.gen(function* () {
			const task = Schedule.hourly().dispatch(Flaky);
			expect(task).toMatchObject({ name: "Flaky", cron: "0 * * * *", timezone: undefined });
			yield* runSchedule([task], "0 * * * *");
			expect(yield* sent).toEqual([
				{ job: "Flaky", payload: {}, tries: 2, backoff: [], timeout: 60_000 },
			]);
		}).pipe(Effect.provide(queues)),
	);

	it("builds cron expressions", () => {
		expect(Schedule.dailyAt("09:30").expression).toBe("30 9 * * *");
		expect(Schedule.weeklyOn("monday", "08:00").expression).toBe("0 8 * * 1");
		expect(Schedule.monthlyOn(1).expression).toBe("0 0 1 * *");
		expect(Schedule.hourlyAt(15).expression).toBe("15 * * * *");
		expect(() => Schedule.dailyAt("25:00")).toThrow(/HH:MM/);
		for (const bad of [
			"daily",
			"61 * * * *",
			"* * * *",
			"*/0 * * * *",
			"5-1 * * * *",
			"* * * FOO *",
			// A step larger than its field: Effect's Cron refuses it, the old parser ran it once.
			"*/60 * * * *",
			"0 */24 * * *",
			"0 0 * 5/20 *",
			"0 0 * * */8",
			// Cron extensions and a seconds field, which spacefn doesn't take.
			"0 0 L * *",
			"0 0 * * 1#2",
			"0 0 * * ?",
			"0 0 0 * * *",
		])
			expect(() => Schedule.cron(bad)).toThrow(/not a valid cron/);
	});

	it("converts a timezone's times to UTC", () => {
		// Asia/Yangon is UTC+6:30 all year.
		expect(Schedule.dailyAt("09:00").timezone("Asia/Yangon").run(Effect.void).cron).toBe(
			"30 2 * * *",
		);
		expect(Schedule.weeklyOn("monday", "03:00").timezone("Asia/Yangon").run(Effect.void).cron).toBe(
			"30 20 * * 0",
		);
		expect(toUtc("0 22 * * 5", -180)).toBe("0 1 * * 6");
		expect(toUtc("0,30 * * * *", 390)).toBe("0,30 * * * *");
		expect(toUtc("15 * * * *", 330)).toBe("45 * * * *");
		expect(() => toUtc("0 3 1 * *", 390)).toThrow(/day of the month/);
		expect(() => Schedule.daily().timezone("Mars/Base")).toThrow();
	});

	it.effect("keeps a timezone's local time through daylight saving changes", () =>
		Effect.gen(function* () {
			// 09:00 in New York is 14:00 UTC in winter and 13:00 UTC in summer.
			const task = Schedule.dailyAt("09:00").timezone("America/New_York").run(note("ny"));
			expect([...task.crons].sort()).toEqual(["0 13 * * *", "0 14 * * *"]);
			expect(scheduleCrons([task, Schedule.daily().run(Effect.void)]).sort()).toEqual([
				"0 0 * * *",
				"0 13 * * *",
				"0 14 * * *",
			]);
			const winter = new Date("2026-01-15T14:00:00Z");
			const summer = new Date("2026-07-15T13:00:00Z");
			// Both triggers fire every day; the task runs on the one that is 09:00 there.
			yield* runSchedule([task], "0 13 * * *", winter);
			expect(yield* lines).toEqual([]);
			yield* runSchedule([task], "0 14 * * *", winter);
			expect(yield* lines).toEqual(["ny"]);
			yield* runSchedule([task], "0 14 * * *", summer);
			expect(yield* lines).toEqual(["ny"]);
			yield* runSchedule([task], "0 13 * * *", summer);
			expect(yield* lines).toEqual(["ny", "ny"]);
			// No daylight saving time, one trigger.
			expect(Schedule.daily().timezone("Asia/Yangon").run(Effect.void).crons).toEqual([
				"30 17 * * *",
			]);
		}).pipe(Effect.provide(withLog)),
	);

	it("writes a Cloudflare trigger's days of the week as names", () => {
		// Cloudflare counts 1 as Sunday, so a number would run a day early.
		expect(cloudflareCron("0 8 * * 1")).toBe("0 8 * * MON");
		expect(cloudflareCron("0 9 * * 1-5")).toBe("0 9 * * MON,TUE,WED,THU,FRI");
		expect(cloudflareCron("0 0 * * 0")).toBe("0 0 * * SUN");
		expect(cloudflareCron("0 0 * * 7")).toBe("0 0 * * SUN");
		expect(cloudflareCron("0 0 * * */2")).toBe("0 0 * * SUN,TUE,THU,SAT");
		expect(cloudflareCron("0 9 * * mon-fri")).toBe("0 9 * * MON,TUE,WED,THU,FRI");
		expect(cloudflareCron("*/5 * 1 * *")).toBe("*/5 * 1 * *");
	});

	it("matches cron expressions by UTC minute", () => {
		// A Wednesday.
		const at = (iso: string) => new Date(`2026-11-18T${iso}:00Z`);
		expect(cronMatches("0 3 * * *", at("03:00"))).toBe(true);
		expect(cronMatches("0 3 * * *", at("03:01"))).toBe(false);
		// Anywhere in the minute, as a trigger may fire a few seconds late.
		expect(cronMatches("0 3 * * *", new Date("2026-11-18T03:00:42.5Z"))).toBe(true);
		expect(cronMatches("*/15 * * * *", at("10:45"))).toBe(true);
		expect(cronMatches("*/15 * * * *", at("10:50"))).toBe(false);
		expect(cronMatches("5/20 * * * *", at("10:45"))).toBe(true);
		expect(cronMatches("0 9-17 * * MON-FRI", at("12:00"))).toBe(true);
		expect(cronMatches("0 9 * * SAT,SUN", at("09:00"))).toBe(false);
		expect(cronMatches("0 9 * NOV 3", at("09:00"))).toBe(true);
		expect(cronMatches("0 0 * * 7", new Date("2026-11-22T00:00:00Z"))).toBe(true);
		expect(cronMatches("0 9 18 * *", at("09:00"))).toBe(true);
		expect(cronMatches("0 9 */17 * *", at("09:00"))).toBe(true);
		expect(cronMatches("0 9 1 * *", at("09:00"))).toBe(false);
	});

	it("refuses a day of the month and a day of the week together", () => {
		// Crons disagree on which days these mean, and EventBridge takes neither.
		for (const both of ["0 9 1 * WED", "0 0 */2 * 1", "0 0 1-31 * 0-6"]) {
			expect(() => Schedule.cron(both)).toThrow(
				/both the day of the month and the day of the week/,
			);
			expect(cronMatches(both, new Date("2026-11-18T09:00:00Z"))).toBe(false);
		}
	});
});
