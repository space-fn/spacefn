import {
	Cause,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	Option,
	Predicate,
	Result,
	Schema,
} from "effect";

import { AfterCommit } from "../db/after-commit.ts";
import { isModelRef, refModel, type ModelRef, type RefRequirements } from "../db/model/ref.ts";
import type { DurationInput } from "../duration.ts";
import { SpaceError } from "../http/errors.ts";
import { INFRA, type ResourceId } from "../resource.ts";
import { Lock, LockError } from "../services/lock.ts";
import { Queue, QueueError, type QueueResource } from "../services/queue.ts";

/** A Job's or Event's fields: Schemas, and `Model.ref(...)`s for rows. */
export type PayloadFields = Readonly<Record<string, Schema.Top | ModelRef>>;

type RefKeys<F> = { [K in keyof F]: F[K] extends ModelRef ? K : never }[keyof F];
type SchemaFields<F> = { readonly [K in Exclude<keyof F, RefKeys<F>>]: F[K] & Schema.Top };
type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** The values of a Job's or Event's fields: a row for each `Model.ref`. */
export type Payload<F> = 0 extends 1 & F
	? any
	: Simplify<
			Schema.Struct.Type<SchemaFields<F>> & {
				readonly [K in RefKeys<F>]: F[K] extends ModelRef<infer M> ? InstanceType<M> : never;
			}
		>;

/** What loading a payload's rows needs: their databases. */
export type PayloadRequirements<F> = RefRequirements<F[keyof F]>;

/** One run of a Job, as its handler sees it. */
export interface JobRun {
	/** The queue message's id. */
	readonly id: string;
	/** 1 on the first run. */
	readonly attempts: number;
}

/**
 * Makes a Job a Unique job: a second dispatch with the same key is dropped
 * while the first holds its Lock.
 */
export interface UniqueOptions<P> {
	/** The key two dispatches share when they are the same work: a shop's id, say. */
	readonly key: (payload: P) => string;
	/** How long the Lock is held at most, so a crashed worker can't keep it. Required. */
	readonly ttl: DurationInput;
	/**
	 * When the Lock is freed: once the Job is done, whether it succeeded or
	 * was given up (the default), or once it starts.
	 */
	readonly until?: "done" | "started";
}

export interface JobOptions<Name extends string> {
	/** The queue the Job runs on. Several Jobs can share one. */
	readonly queue: QueueResource<Name>;
	/**
	 * Runs in all before the Job is given up: failed runs, and runs that never
	 * finished because their process died. Default 3.
	 */
	readonly tries?: number;
	/**
	 * Wait before each retry: one duration for all, or one per retry with the
	 * last repeated (`["10 seconds", "1 minute", "10 minutes"]`). Default none.
	 */
	readonly backoff?: DurationInput | readonly DurationInput[];
	/**
	 * How long one run may take before it is interrupted and counts as failed.
	 * Default 1 minute.
	 */
	readonly timeout?: DurationInput;
}

/** What `Job.Class(tag)` returns: a Unique job's class when the options have `unique`. */
export interface JobClassBuilder<Self> {
	<const F extends PayloadFields, const Name extends string, E = never, R = never>(
		fields: F,
		options: JobOptions<Name> & {
			/** Drops a dispatch while another with the same key is queued or running. */
			readonly unique: UniqueOptions<Payload<F>>;
		},
		handler: (payload: Payload<F>, run: JobRun) => Effect.Effect<void, E, R>,
	): JobClass<Self, F, Name, R | PayloadRequirements<F>, true>;
	<const F extends PayloadFields, const Name extends string, E = never, R = never>(
		fields: F,
		options: JobOptions<Name> & { readonly unique?: undefined },
		handler: (payload: Payload<F>, run: JobRun) => Effect.Effect<void, E, R>,
	): JobClass<Self, F, Name, R | PayloadRequirements<F>>;
}

/** A run's time limit when the Job gives none. */
export const DEFAULT_TIMEOUT_MILLIS = 60_000;

/**
 * Where a queue's given-up Jobs are kept: a queue of its own, which nothing
 * consumes. `emails` gives `emails-failed`.
 */
export const failedQueue = (queue: string) => `${queue}-failed`;

export interface DispatchOptions {
	/** Run no sooner than this. */
	readonly delay?: DurationInput;
	/** Overrides the Job's `tries` for this dispatch. */
	readonly tries?: number;
	/** Overrides the Job's `backoff` for this dispatch. */
	readonly backoff?: DurationInput | readonly DurationInput[];
}

/** What is queued for a Job: which Job, its encoded payload, and how to retry it. */
export interface JobEnvelope {
	readonly job: string;
	readonly payload: unknown;
	readonly tries: number;
	/** Milliseconds before each retry, the last repeated. */
	readonly backoff: readonly number[];
	/** Milliseconds one run may take. Not there on a message from before Jobs had one. */
	readonly timeout?: number | undefined;
	/**
	 * When to run it (epoch milliseconds), set when the delay is longer than
	 * the Platform holds a message: delivered early, it is delayed again.
	 */
	readonly due?: number | undefined;
	/** The Lock a Unique job holds: its store key and token, freed when it is done or started. */
	readonly unique?: { readonly lock: string; readonly token: string } | undefined;
	/** The rest of its Chain, when it is in one. */
	readonly chain?: JobChain | undefined;
}

/** A Job of a Chain, queued as it is when the one before it succeeds. */
export interface ChainLink {
	readonly job: string;
	readonly queue: string;
	readonly payload: unknown;
	readonly tries: number;
	readonly backoff: readonly number[];
	readonly timeout: number;
}

/** What rides in the envelope of a Job in a Chain: the Jobs after it, and the one to queue if it fails. */
export interface JobChain {
	readonly next: readonly ChainLink[];
	readonly catch?: ChainLink | undefined;
}

const Link = Schema.Struct({
	job: Schema.String,
	queue: Schema.String,
	payload: Schema.Unknown,
	tries: Schema.Number,
	backoff: Schema.Array(Schema.Number),
	timeout: Schema.Number,
});

const Envelope = Schema.Struct({
	job: Schema.String,
	payload: Schema.Unknown,
	tries: Schema.Number,
	backoff: Schema.Array(Schema.Number),
	timeout: Schema.optional(Schema.Number),
	due: Schema.optional(Schema.Number),
	unique: Schema.optional(Schema.Struct({ lock: Schema.String, token: Schema.String })),
	chain: Schema.optional(Schema.Struct({ next: Schema.Array(Link), catch: Schema.optional(Link) })),
});

/** A payload whose rows were loaded, the row that is gone, or why it doesn't fit the fields. */
type Loaded =
	| { readonly found: true; readonly payload: unknown }
	| { readonly found: false; readonly missing: string }
	| { readonly found: false; readonly unreadable: Schema.SchemaError };

/** @internal What spacefn reads of a Job class. */
export interface JobInfo {
	readonly tag: string;
	readonly queue: string;
	readonly queueResource: QueueResource<string>;
	readonly tries: number;
	readonly backoff: readonly number[];
	readonly timeout: number;
	readonly unique:
		| {
				readonly key: (payload: unknown) => string;
				readonly millis: number;
				readonly until: "done" | "started";
		  }
		| undefined;
	readonly encode: (payload: unknown) => Effect.Effect<unknown, Schema.SchemaError>;
	readonly load: (wire: unknown) => Effect.Effect<Loaded, unknown, any>;
	readonly handle: (payload: unknown, run: JobRun) => Effect.Effect<void, unknown, any>;
	/** `dispatch`, with the rest of a Chain. */
	readonly dispatch: (
		payload: unknown,
		options: DispatchOptions,
		chain: JobChain | undefined,
	) => Effect.Effect<boolean, QueueError | LockError, any>;
}

/** A Job class's instance: its payload, and the queue it runs on for `Job.chain`'s type. */
export type JobInstance<F, Name extends string> = Payload<F> & { readonly "~spacefn/queue"?: Name };

export const JobTypeId = "~spacefn/Job";

/**
 * A Job class, from `Job.Class`. `R` is what running it needs, for the check
 * in `App.make` when the App's entry lists it in `jobs`. `Unique` is true for
 * a Unique job, whose dispatch takes a Lock.
 */
export interface JobClass<
	Self,
	F extends PayloadFields,
	Name extends string,
	R,
	Unique extends boolean = false,
> {
	new (payload: Payload<F>): JobInstance<F, Name>;
	readonly [JobTypeId]: JobInfo;
	readonly tag: string;
	/** The queue it runs on. */
	readonly queue: Name;
	/**
	 * Queues the Job. The App needs the queue in its `uses`. Rows are queued by
	 * their key; the payload is encoded now, so a bad one fails here. `false`
	 * when a Unique job's key is held, and the dispatch was dropped. A Job
	 * with no fields takes no payload: `Prune.dispatch()`.
	 */
	dispatch(
		...args: {} extends Payload<F>
			? [payload?: Payload<F>, options?: DispatchOptions]
			: [payload: Payload<F>, options?: DispatchOptions]
	): Effect.Effect<
		boolean,
		QueueError | (Unique extends true ? LockError : never),
		ResourceId<`queue:${Name}`> | (Unique extends true ? Lock : never)
	>;
	readonly "~spacefn/self"?: Self;
	readonly "~spacefn/requires"?: (_: never) => R;
}

export type AnyJob = JobClass<any, any, string, any, any>;

/** What a Job class needs to run: its handler's and its rows' services, and its queue. */
export type JobRequirements<J> =
	J extends JobClass<any, any, infer N, infer R, any> ? R | ResourceId<`queue:${N}`> : never;

export const isJob = (value: unknown): value is AnyJob => Predicate.hasProperty(value, JobTypeId);

export const jobInfo = (job: AnyJob): JobInfo => job[JobTypeId];

const millis = (backoff: DurationInput | readonly DurationInput[] | undefined): number[] =>
	backoff === undefined
		? []
		: (Array.isArray(backoff) ? backoff : [backoff as DurationInput]).map((input) =>
				Duration.toMillis(Duration.fromInputUnsafe(input)),
			);

const checkTries = (tag: string, tries: number) => {
	if (!Number.isInteger(tries) || tries < 1)
		throw new Error(`Job ${tag}: tries must be a whole number of at least 1, got ${tries}`);
	return tries;
};

const checkUnique = (tag: string, unique: UniqueOptions<any> | undefined): JobInfo["unique"] => {
	if (unique === undefined) return undefined;
	const millis = Duration.toMillis(Duration.fromInputUnsafe(unique.ttl));
	if (!Number.isFinite(millis) || millis <= 0)
		throw new Error(`Job ${tag}: unique.ttl must be a time above zero`);
	return { key: unique.key, millis, until: unique.until ?? "done" };
};

/** Frees a Unique job's Lock; one that fails frees itself once its time passes. */
const releaseUnique = (envelope: {
	readonly job: string;
	readonly unique?: JobEnvelope["unique"];
}) =>
	envelope.unique === undefined
		? Effect.void
		: Effect.gen(function* () {
				const { lock, token } = envelope.unique!;
				const store = yield* Effect.serviceOption(Lock);
				if (Option.isNone(store)) return;
				yield* store.value
					.release(lock, token)
					.pipe(
						Effect.catchCause((cause) =>
							Effect.logWarning(
								`Job ${envelope.job}: its unique Lock wasn't freed; it frees in its time`,
								cause,
							),
						),
					);
			});

const checkTimeout = (tag: string, timeout: DurationInput | undefined) => {
	if (timeout === undefined) return DEFAULT_TIMEOUT_MILLIS;
	const millis = Duration.toMillis(Duration.fromInputUnsafe(timeout));
	if (!Number.isFinite(millis) || millis <= 0)
		throw new Error(`Job ${tag}: timeout must be a time above zero`);
	return millis;
};

/** @internal Codes a payload for the queue: each row as its key. Shared with Events. */
export const payloadCodec = (fields: PayloadFields) => {
	const wire: Record<string, Schema.Top> = {};
	const refs: [string, ReturnType<typeof refModel>][] = [];
	for (const [key, field] of Object.entries(fields)) {
		if (isModelRef(field)) {
			const model = refModel(field);
			wire[key] = model.fields[model.primaryKey] as Schema.Top;
			refs.push([key, model]);
		} else wire[key] = field;
	}
	const struct = Schema.Struct(wire) as unknown as Schema.Codec<
		Record<string, unknown>,
		unknown,
		never,
		never
	>;
	const encodeStruct = Schema.encodeUnknownEffect(struct);
	const decodeStruct = Schema.decodeUnknownEffect(struct);
	const encode = (payload: unknown) => {
		const flat: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
		for (const [key, model] of refs)
			flat[key] = (flat[key] as Record<string, unknown>)?.[model.primaryKey];
		return encodeStruct(flat);
	};
	const load = (input: unknown) =>
		Effect.gen(function* () {
			const read = yield* Effect.result(decodeStruct(input));
			if (Result.isFailure(read)) return { found: false, unreadable: read.failure } as const;
			const decoded: Record<string, unknown> = { ...read.success };
			for (const [key, model] of refs) {
				const row = yield* model.find(decoded[key]);
				if (Option.isNone(row))
					return { found: false, missing: `${model.name} ${String(decoded[key])}` } as const;
				decoded[key] = row.value;
			}
			return { found: true, payload: decoded } as const;
		});
	return { encode, load };
};

export interface JobDispatcherShape {
	readonly dispatch: (
		job: AnyJob,
		envelope: JobEnvelope,
		options: DispatchOptions,
	) => Effect.Effect<void, QueueError>;
}

/**
 * Where `dispatch` sends Jobs. Unset, it is the Job's queue; a test can
 * provide one that runs them inline (with {@link runEnvelope}) or records them.
 */
export const JobDispatcher = Context.Reference<JobDispatcherShape | undefined>(
	"spacefn/JobDispatcher",
	{ defaultValue: () => undefined },
);

/**
 * Declares a Job: a payload and what to do with it, run later on a queue.
 * List it in the `jobs` of the `entry.ts` of the App that runs its queue.
 *
 * ```ts
 * export class SendWelcome extends Job.Class<SendWelcome>("SendWelcome")(
 *   { user: Model.ref(User) },
 *   { queue: Emails, tries: 5, backoff: "1 minute" },
 *   ({ user }) => Mail.send(new WelcomeMail({ to: user.email, name: user.name })),
 * ) {}
 *
 * yield* SendWelcome.dispatch({ user }, { delay: "10 minutes" });
 * ```
 *
 * A failing Job is retried until it has run `tries` times, then moved to its
 * queue's failed queue (`emails-failed`) and logged. A payload that doesn't
 * fit the fields is moved there on its first run. A run longer than
 * `timeout` is interrupted and counts as failed. A row from `Model.ref`
 * that is gone by then drops the Job. Dispatched inside `Db.transaction`, a
 * Job is sent once the transaction commits, and not at all when it rolls back.
 */
export const Class =
	<Self = never>(tag: string): JobClassBuilder<Self> =>
	(
		fields: PayloadFields,
		options: JobOptions<string> & { readonly unique?: UniqueOptions<any> | undefined },
		handler: (payload: any, run: JobRun) => Effect.Effect<void, unknown, unknown>,
	): never => {
		const queue = options.queue;
		const info: JobInfo = {
			tag,
			queue: queue[INFRA].name,
			queueResource: queue as unknown as QueueResource<string>,
			tries: checkTries(tag, options.tries ?? 3),
			backoff: millis(options.backoff),
			timeout: checkTimeout(tag, options.timeout),
			unique: checkUnique(tag, options.unique),
			...payloadCodec(fields),
			handle: handler as JobInfo["handle"],
			dispatch: (payload, dispatch, chain) => dispatchJob(payload, dispatch, chain),
		};
		const dispatchJob = (
			payload: unknown,
			dispatch: DispatchOptions,
			chain: JobChain | undefined,
		) =>
			Effect.gen(function* () {
				const wire = yield* info.encode(payload).pipe(
					Effect.mapError(
						(cause) =>
							new QueueError({
								queue: info.queue,
								message: `Job ${tag}: the payload can't be encoded`,
								cause,
							}),
					),
				);
				// A Unique job takes its Lock now, so of two dispatches at once only one is sent.
				let unique: JobEnvelope["unique"];
				if (info.unique) {
					const lock = `lock:job:${tag}:${info.unique.key(payload)}`;
					const token = crypto.randomUUID();
					const store = yield* Lock;
					if (!(yield* store.acquire(lock, token, info.unique.millis))) return false;
					unique = { lock, token };
				}
				const envelope: JobEnvelope = {
					job: tag,
					payload: wire,
					tries: dispatch.tries === undefined ? info.tries : checkTries(tag, dispatch.tries),
					backoff: dispatch.backoff === undefined ? info.backoff : millis(dispatch.backoff),
					timeout: info.timeout,
					...(unique ? { unique } : {}),
					...(chain ? { chain } : {}),
				};
				const dispatcher = yield* JobDispatcher;
				const handle = dispatcher ? undefined : yield* info.queueResource;
				const send = Effect.gen(function* () {
					if (dispatcher)
						return yield* dispatcher.dispatch(Job as unknown as AnyJob, envelope, dispatch);
					if (dispatch.delay === undefined) return yield* handle!.send(envelope);
					const delay = Duration.toMillis(Duration.fromInputUnsafe(dispatch.delay));
					const max = handle!.maxDelay;
					if (max === undefined || delay <= max)
						return yield* handle!.send(envelope, { delay: dispatch.delay });
					// Longer than the Platform holds a message: sent for as long as it does, then delayed again.
					const now = yield* Clock.currentTimeMillis;
					return yield* handle!.send(
						{ ...envelope, due: now + delay },
						{ delay: Duration.millis(max) },
					);
				});
				// Inside a transaction it waits for the commit: a worker would not find the rows yet,
				// and a rollback must not leave the Job behind.
				// A Unique job's Lock is freed when its send fails, so the next dispatch isn't dropped.
				const sent = unique ? send.pipe(Effect.tapError(() => releaseUnique(envelope))) : send;
				const deferred = yield* AfterCommit;
				if (deferred) deferred.push(sent);
				else yield* sent;
				return true;
			}).pipe(
				Effect.withSpan("job.dispatch", {
					attributes: { "job.name": tag, "messaging.destination.name": info.queue },
				}),
			);
		class Job {
			static readonly [JobTypeId] = info;
			static readonly tag = tag;
			static readonly queue = info.queue;
			static dispatch(payload: unknown = {}, dispatch: DispatchOptions = {}) {
				return dispatchJob(payload, dispatch, undefined);
			}
			constructor(payload: object) {
				Object.assign(this, payload);
			}
		}
		Object.defineProperty(Job, "name", { value: tag });
		return Job as never;
	};

/** The queue a Job instance's class runs on, from its brand. */
type InstanceQueue<I> = I extends { readonly "~spacefn/queue"?: infer N }
	? Extract<N, string>
	: never;

export interface ChainOptions {
	/** Queued once, if a Job of the Chain is given up or dropped; the rest of the Chain never runs. */
	readonly catch?: object | undefined;
}

const instanceJob = (instance: object, where: string): AnyJob => {
	const job = (instance as { constructor?: unknown }).constructor;
	if (!isJob(job)) throw new Error(`Job.chain: ${where} is not a Job, made with new`);
	if (jobInfo(job).unique)
		throw new Error(
			`Job.chain: ${jobInfo(job).tag} is a Unique job; a Chain doesn't take its Lock`,
		);
	return job;
};

const chainLink = (instance: object, where: string) =>
	Effect.gen(function* () {
		const info = jobInfo(instanceJob(instance, where));
		const payload = yield* info.encode({ ...instance }).pipe(
			Effect.mapError(
				(cause) =>
					new QueueError({
						queue: info.queue,
						message: `Job ${info.tag}: the payload can't be encoded`,
						cause,
					}),
			),
		);
		const link: ChainLink = {
			job: info.tag,
			queue: info.queue,
			payload,
			tries: info.tries,
			backoff: info.backoff,
			timeout: info.timeout,
		};
		return link;
	});

/**
 * Queues `jobs` one after another: each is queued on its own queue once the
 * one before it succeeds, so only the first is queued now. A Job given up (or
 * dropped, its rows gone) stops the Chain and queues `catch`. The App needs
 * the first Job's queue in its `uses`; every later Job's App needs the queue
 * of the Job that comes after it.
 */
export const chain = <const Jobs extends readonly [object, ...object[]]>(
	jobs: Jobs,
	options: ChainOptions = {},
): Effect.Effect<void, QueueError, ResourceId<`queue:${InstanceQueue<Jobs[0]>}`>> => {
	const [first, ...rest] = jobs;
	const firstJob = instanceJob(first, "the first");
	// Checked now, as the Chain is written, not when it is queued.
	rest.forEach((job, i) => instanceJob(job, `Job ${i + 2}`));
	if (options.catch !== undefined) instanceJob(options.catch, "catch");
	return Effect.gen(function* () {
		const next = yield* Effect.forEach(rest, (job, i) => chainLink(job, `Job ${i + 2}`));
		const caught =
			options.catch === undefined ? undefined : yield* chainLink(options.catch, "catch");
		yield* jobInfo(firstJob).dispatch(
			{ ...first },
			{},
			{
				next,
				...(caught ? { catch: caught } : {}),
			},
		);
	}) as never;
};

/** Sends a Chain's link to its queue, with what remains of the Chain. */
const sendLink = (link: ChainLink, chain: JobChain | undefined) =>
	Effect.gen(function* () {
		const sender = yield* Effect.serviceOption(Queue);
		if (Option.isNone(sender))
			return yield* Effect.fail(new QueueError({ queue: link.queue, message: "no Queue service" }));
		const envelope: JobEnvelope = {
			job: link.job,
			payload: link.payload,
			tries: link.tries,
			backoff: link.backoff,
			timeout: link.timeout,
			...(chain ? { chain } : {}),
		};
		yield* sender.value.send(link.queue, envelope);
	});

/** How a run ended, for the consumer to settle the message. */
export type RunOutcome =
	| "done"
	| "dropped"
	/** Given up, and kept in the queue's failed queue. */
	| "failed"
	| "postponed"
	| { readonly retryIn: number | undefined };

/**
 * Runs one queued Job: finds its class among `jobs`, loads its rows and runs
 * it, for at most its `timeout` (and `limit` milliseconds, where the
 * Platform ends the run sooner). A failure gives a retry while tries remain;
 * after that it is given up: moved to the queue's failed queue and logged. So
 * is one delivered more often than its tries, whose runs never finished. A
 * message that isn't a Job is dropped. One that isn't due yet (a delay longer
 * than the Platform holds a message) is sent again instead.
 */
export const runEnvelope = (
	queue: string,
	jobs: readonly AnyJob[],
	body: unknown,
	run: JobRun,
	limit: number = Infinity,
): Effect.Effect<RunOutcome, never, any> =>
	Effect.gen(function* () {
		const decoded = yield* Effect.exit(Schema.decodeUnknownEffect(Envelope)(body));
		if (Exit.isFailure(decoded)) {
			yield* Effect.logError(
				`Queue ${queue}: message ${run.id} is not a Job, dropped`,
				decoded.cause,
			);
			return "dropped" as const;
		}
		const envelope = decoded.value;
		const outcome: RunOutcome = yield* Effect.gen(function* () {
			if (envelope.due !== undefined) {
				const wait = envelope.due - (yield* Clock.currentTimeMillis);
				if (wait > 0) {
					const sender = yield* Queue;
					const delay = Duration.millis(Math.min(wait, sender.maxDelay ?? wait));
					const sent = yield* Effect.exit(sender.send(queue, envelope, { delay }));
					if (Exit.isSuccess(sent)) return "postponed" as const;
					// Not sent again: this delivery stays, and comes back by itself.
					yield* Effect.logWarning(`Job ${envelope.job} couldn't be delayed again`, sent.cause);
					return { retryIn: undefined };
				}
			}
			const { backoff } = envelope;
			const backoffAt = (attempt: number) =>
				backoff.length === 0 ? undefined : backoff[Math.min(attempt, backoff.length) - 1];
			// Kept with why it failed, so it can be read and sent again; never dropped unseen.
			const giveUp = (why: string, cause?: Cause.Cause<unknown> | SpaceError) =>
				Effect.gen(function* () {
					const to = failedQueue(queue);
					const error =
						cause === undefined
							? undefined
							: (Cause.isCause(cause) ? Cause.pretty(cause) : cause.message).slice(0, 2000);
					const failed = { at: yield* Clock.currentTimeMillis, attempts: run.attempts, why, error };
					// No Queue at all (a consumer run by hand) counts as not moved.
					const sender = yield* Effect.serviceOption(Queue);
					const kept = yield* Effect.exit(
						Option.isSome(sender)
							? sender.value.send(to, { ...envelope, failed })
							: Effect.fail(new QueueError({ queue: to, message: "no Queue service" })),
					);
					if (Exit.isSuccess(kept)) {
						yield* Effect.logError(
							`Job ${envelope.job} ${why} after ${run.attempts} tries, moved to queue "${to}"`,
							cause,
						);
						return "failed" as const;
					}
					// Not kept: it stays on its queue, where the Platform's own limit ends it.
					yield* Effect.logError(
						`Job ${envelope.job} ${why} after ${run.attempts} tries and couldn't be moved to queue "${to}"`,
						kept.cause,
					);
					return { retryIn: backoffAt(run.attempts) };
				});
			// Its earlier runs never finished (the process died or was ended), or they would have counted.
			if (run.attempts > envelope.tries)
				return yield* giveUp(`never finished in ${envelope.tries} runs`);
			const retryOr = (why: string, cause: Cause.Cause<unknown> | SpaceError) =>
				run.attempts >= envelope.tries
					? giveUp(why, cause)
					: Effect.logWarning(`Job ${envelope.job} ${why}, retrying`, cause).pipe(
							Effect.as({ retryIn: backoffAt(run.attempts) }),
						);
			const job = jobs.find((candidate) => jobInfo(candidate).tag === envelope.job);
			if (!job) return yield* retryOr("has no class", noJob(queue, envelope.job));
			const info = jobInfo(job);
			const most = Math.min(envelope.timeout ?? DEFAULT_TIMEOUT_MILLIS, limit);
			const exit = yield* Effect.exit(
				Effect.gen(function* () {
					const loaded = yield* info.load(envelope.payload);
					if ("unreadable" in loaded) return loaded;
					if (!loaded.found) {
						yield* Effect.logWarning(`Job ${info.tag}: ${loaded.missing} is gone, dropped`);
						return "dropped" as const;
					}
					if (info.unique?.until === "started") yield* releaseUnique(envelope);
					yield* info.handle(new (job as any)(loaded.payload), run);
					return "done" as const;
				}).pipe(Effect.timeoutOption(Duration.millis(most)), Effect.withSpan(`Job ${info.tag}`)),
			);
			if (Exit.isFailure(exit)) return yield* retryOr("failed", exit.cause);
			if (Option.isSome(exit.value)) {
				const outcome = exit.value.value;
				const next = envelope.chain?.next ?? [];
				if (outcome === "done" && next.length > 0) {
					const [link, ...rest] = next;
					const { catch: caught } = envelope.chain!;
					const queued = yield* Effect.exit(
						sendLink(link!, { next: rest, ...(caught ? { catch: caught } : {}) }),
					);
					// Not queued: the Job runs again, so the Chain isn't lost.
					if (Exit.isFailure(queued))
						return yield* retryOr("couldn't queue the next Job of its Chain", queued.cause);
				}
				if (typeof outcome === "string") return outcome;
				// The same on every try (a payload from before a deploy changed the fields): kept now.
				return yield* giveUp(
					"has a payload that doesn't fit its fields",
					Cause.fail(outcome.unreadable),
				);
			}
			return yield* retryOr(
				`ran longer than ${Duration.format(Duration.millis(most))}`,
				Cause.fail("timeout"),
			);
		});
		// A Unique job's Lock is freed once it is done, succeeded or given up; not between tries.
		if (outcome === "done" || outcome === "dropped" || outcome === "failed")
			yield* releaseUnique(envelope);
		// A Chain stops at a Job given up or dropped, and queues its `catch`.
		const caught = envelope.chain?.catch;
		if (caught && (outcome === "dropped" || outcome === "failed"))
			yield* sendLink(caught, undefined).pipe(
				Effect.catchCause((cause) =>
					Effect.logError(
						`Job ${envelope.job}: its Chain's catch Job ${caught.job} wasn't queued`,
						cause,
					),
				),
			);
		return outcome;
	}).pipe(
		Effect.withSpan("job.run", {
			attributes: { "messaging.message.id": run.id, "messaging.attempts": run.attempts },
		}),
	);

/** A delivered message as the target hands it over: the raw body, plus how to settle it. */
export interface Delivery {
	readonly id: string;
	readonly body: unknown;
	readonly attempts: number;
	readonly ack: Effect.Effect<void>;
	readonly retry: (delay: Duration.Duration | undefined) => Effect.Effect<void>;
}

/** The most of `jobs`' queue that run at once, from `Queue.make(name, { concurrency })`. */
export const queueConcurrency = (jobs: readonly AnyJob[]): number | undefined =>
	jobs.length === 0 ? undefined : jobInfo(jobs[0]!).queueResource[INFRA].concurrency;

/**
 * Runs a batch of one queue's messages, settling each: one by one, or up to
 * `concurrency` at once where the Platform leaves the cap to the consumer
 * (Bun). Never fails.
 */
export const consumeBatch = (
	queue: string,
	jobs: readonly AnyJob[],
	deliveries: ReadonlyArray<Delivery>,
	/** True once the process is stopping: the messages not started yet are left unsettled. */
	stopping: () => boolean = () => false,
	/** The milliseconds the Platform leaves the next Job, where it ends a run itself. */
	limit: () => number = () => Infinity,
	concurrency: number = 1,
): Effect.Effect<void, never, any> =>
	Effect.forEach(
		deliveries,
		(delivery) =>
			stopping()
				? Effect.void
				: runEnvelope(queue, jobs, delivery.body, delivery, limit()).pipe(
						Effect.flatMap((outcome) =>
							typeof outcome === "string"
								? delivery.ack
								: delivery.retry(
										outcome.retryIn === undefined ? undefined : Duration.millis(outcome.retryIn),
									),
						),
					),
		{ discard: true, concurrency },
	).pipe(
		Effect.withSpan("queue.process", {
			kind: "consumer",
			attributes: {
				"messaging.destination.name": queue,
				"messaging.batch.message_count": deliveries.length,
			},
		}),
	);

/** The queues the `jobs` run on, each with its Jobs. */
export const jobsByQueue = (jobs: readonly AnyJob[]): ReadonlyMap<string, readonly AnyJob[]> => {
	const queues = new Map<string, AnyJob[]>();
	for (const job of jobs) {
		const { queue } = jobInfo(job);
		queues.set(queue, [...(queues.get(queue) ?? []), job]);
	}
	return queues;
};

const noJob = (queue: string, tag: string): SpaceError =>
	new SpaceError({
		code: "JOB_UNKNOWN",
		message: `Queue "${queue}" has a ${tag} Job, but no Job class of that name runs here`,
		hint: `List ${tag} in the jobs of the entry.ts of the App that runs queue "${queue}".`,
	});

/** Thrown into the Platform when a batch arrives for a queue no Job here runs on, so it is redelivered. */
export const noConsumer = (queue: string): SpaceError =>
	new SpaceError({
		code: "QUEUE_NO_CONSUMER",
		message: `No Job of this App runs on queue "${queue}"`,
		hint: `List the Jobs of queue "${queue}" in the jobs of the entry.ts of the App that runs them.`,
	});
