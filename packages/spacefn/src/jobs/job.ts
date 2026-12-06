import { Clock, Context, Duration, Effect, Exit, Option, Predicate, Schema } from "effect";

import { isModelRef, refModel, type ModelRef, type RefRequirements } from "../db/model/ref.ts";
import { SpaceError } from "../errors.ts";
import { INFRA, type ResourceId } from "../resource.ts";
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

export interface JobOptions<Name extends string> {
	/** The queue the Job runs on. Several Jobs can share one. */
	readonly queue: QueueResource<Name>;
	/** Runs in all before a failing Job is dropped (and logged). Default 3. */
	readonly tries?: number;
	/**
	 * Wait before each retry: one duration for all, or one per retry with the
	 * last repeated (`["10 seconds", "1 minute", "10 minutes"]`). Default none.
	 */
	readonly backoff?: Duration.Input | readonly Duration.Input[];
}

export interface DispatchOptions {
	/** Run no sooner than this. */
	readonly delay?: Duration.Input;
	/** Overrides the Job's `tries` for this dispatch. */
	readonly tries?: number;
	/** Overrides the Job's `backoff` for this dispatch. */
	readonly backoff?: Duration.Input | readonly Duration.Input[];
}

/** What is queued for a Job: which Job, its encoded payload, and how to retry it. */
export interface JobEnvelope {
	readonly job: string;
	readonly payload: unknown;
	readonly tries: number;
	/** Milliseconds before each retry, the last repeated. */
	readonly backoff: readonly number[];
	/**
	 * When to run it (epoch milliseconds), set when the delay is longer than
	 * the Platform holds a message: delivered early, it is delayed again.
	 */
	readonly due?: number | undefined;
}

const Envelope = Schema.Struct({
	job: Schema.String,
	payload: Schema.Unknown,
	tries: Schema.Number,
	backoff: Schema.Array(Schema.Number),
	due: Schema.optional(Schema.Number),
});

/** A payload whose rows were loaded, or the row that is gone. */
type Loaded =
	| { readonly found: true; readonly payload: unknown }
	| { readonly found: false; readonly missing: string };

/** @internal What spacefn reads of a Job class. */
export interface JobInfo {
	readonly tag: string;
	readonly queue: string;
	readonly queueResource: QueueResource<string>;
	readonly tries: number;
	readonly backoff: readonly number[];
	readonly encode: (payload: unknown) => Effect.Effect<unknown, Schema.SchemaError>;
	readonly load: (wire: unknown) => Effect.Effect<Loaded, unknown, any>;
	readonly handle: (payload: unknown, run: JobRun) => Effect.Effect<void, unknown, any>;
}

export const JobTypeId = "~spacefn/Job";

/**
 * A Job class, from `Job.Class`. `R` is what running it needs, for the check
 * in `App.make` when the App's entry lists it in `jobs`.
 */
export interface JobClass<Self, F extends PayloadFields, Name extends string, R> {
	new (payload: Payload<F>): Payload<F>;
	readonly [JobTypeId]: JobInfo;
	readonly tag: string;
	/** The queue it runs on. */
	readonly queue: Name;
	/**
	 * Queues the Job. The App needs the queue in its `uses`. Rows are queued by
	 * their key; the payload is encoded now, so a bad one fails here.
	 */
	dispatch(
		payload: Payload<F>,
		options?: DispatchOptions,
	): Effect.Effect<void, QueueError, ResourceId<`queue:${Name}`>>;
	readonly "~spacefn/self"?: Self;
	readonly "~spacefn/requires"?: (_: never) => R;
}

export type AnyJob = JobClass<any, any, string, any>;

/** What a Job class needs to run: its handler's and its rows' services, and its queue. */
export type JobRequirements<J> =
	J extends JobClass<any, any, infer N, infer R> ? R | ResourceId<`queue:${N}`> : never;

export const isJob = (value: unknown): value is AnyJob => Predicate.hasProperty(value, JobTypeId);

export const jobInfo = (job: AnyJob): JobInfo => job[JobTypeId];

const millis = (backoff: Duration.Input | readonly Duration.Input[] | undefined): number[] =>
	backoff === undefined
		? []
		: (Array.isArray(backoff) ? backoff : [backoff as Duration.Input]).map((input) =>
				Duration.toMillis(Duration.fromInputUnsafe(input)),
			);

const checkTries = (tag: string, tries: number) => {
	if (!Number.isInteger(tries) || tries < 1)
		throw new Error(`Job ${tag}: tries must be a whole number of at least 1, got ${tries}`);
	return tries;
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
			const decoded: Record<string, unknown> = { ...(yield* decodeStruct(input)) };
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
 * A failing Job is retried until it has run `tries` times, then dropped and
 * logged. A row from `Model.ref` that is gone by then drops the Job too.
 */
export const Class =
	<Self = never>(tag: string) =>
	<const F extends PayloadFields, const Name extends string, E = never, R = never>(
		fields: F,
		options: JobOptions<Name>,
		handler: (payload: Payload<F>, run: JobRun) => Effect.Effect<void, E, R>,
	): JobClass<Self, F, Name, R | PayloadRequirements<F>> => {
		const queue = options.queue;
		const info: JobInfo = {
			tag,
			queue: queue[INFRA].name,
			queueResource: queue as unknown as QueueResource<string>,
			tries: checkTries(tag, options.tries ?? 3),
			backoff: millis(options.backoff),
			...payloadCodec(fields),
			handle: handler as JobInfo["handle"],
		};
		class Job {
			static readonly [JobTypeId] = info;
			static readonly tag = tag;
			static readonly queue = info.queue;
			static dispatch(payload: unknown, dispatch: DispatchOptions = {}) {
				return Effect.gen(function* () {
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
					const envelope: JobEnvelope = {
						job: tag,
						payload: wire,
						tries: dispatch.tries === undefined ? info.tries : checkTries(tag, dispatch.tries),
						backoff: dispatch.backoff === undefined ? info.backoff : millis(dispatch.backoff),
					};
					const dispatcher = yield* JobDispatcher;
					if (dispatcher)
						return yield* dispatcher.dispatch(Job as unknown as AnyJob, envelope, dispatch);
					const handle = yield* info.queueResource;
					if (dispatch.delay === undefined) return yield* handle.send(envelope);
					const delay = Duration.toMillis(Duration.fromInputUnsafe(dispatch.delay));
					const max = handle.maxDelay;
					if (max === undefined || delay <= max)
						return yield* handle.send(envelope, { delay: dispatch.delay });
					// Longer than the Platform holds a message: sent for as long as it does, then delayed again.
					const now = yield* Clock.currentTimeMillis;
					return yield* handle.send(
						{ ...envelope, due: now + delay },
						{ delay: Duration.millis(max) },
					);
				}).pipe(
					Effect.withSpan("job.dispatch", {
						attributes: { "job.name": tag, "messaging.destination.name": info.queue },
					}),
				);
			}
			constructor(payload: object) {
				Object.assign(this, payload);
			}
		}
		Object.defineProperty(Job, "name", { value: tag });
		return Job as unknown as JobClass<Self, F, Name, R | PayloadRequirements<F>>;
	};

/** How a run ended, for the consumer to settle the message. */
export type RunOutcome =
	| "done"
	| "dropped"
	| "postponed"
	| { readonly retryIn: number | undefined };

/**
 * Runs one queued Job: finds its class among `jobs`, loads its rows and runs
 * it. A failure gives a retry while tries remain; after that, or for a
 * message that isn't a Job, it is dropped and logged. One that isn't due yet
 * (a delay longer than the Platform holds a message) is sent again instead.
 */
export const runEnvelope = (
	queue: string,
	jobs: readonly AnyJob[],
	body: unknown,
	run: JobRun,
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
		const retryOr = (why: string, cause: unknown) => {
			if (run.attempts >= envelope.tries)
				return Effect.logError(
					`Job ${envelope.job} ${why} after ${run.attempts} tries, dropped`,
					cause,
				).pipe(Effect.as("dropped" as const));
			const { backoff } = envelope;
			const retryIn =
				backoff.length === 0 ? undefined : backoff[Math.min(run.attempts, backoff.length) - 1];
			return Effect.logWarning(`Job ${envelope.job} ${why}, retrying`, cause).pipe(
				Effect.as({ retryIn }),
			);
		};
		const job = jobs.find((candidate) => jobInfo(candidate).tag === envelope.job);
		if (!job) return yield* retryOr("has no class", noJob(queue, envelope.job));
		const info = jobInfo(job);
		const exit = yield* Effect.exit(
			Effect.gen(function* () {
				const loaded = yield* info.load(envelope.payload);
				if (!loaded.found) {
					yield* Effect.logWarning(`Job ${info.tag}: ${loaded.missing} is gone, dropped`);
					return "dropped" as const;
				}
				yield* info.handle(new (job as any)(loaded.payload), run);
				return "done" as const;
			}).pipe(Effect.withSpan(`Job ${info.tag}`)),
		);
		return Exit.isSuccess(exit) ? exit.value : yield* retryOr("failed", exit.cause);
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

/** Runs a batch of one queue's messages, one by one, settling each. Never fails. */
export const consumeBatch = (
	queue: string,
	jobs: readonly AnyJob[],
	deliveries: ReadonlyArray<Delivery>,
	/** True once the process is stopping: the messages not started yet are left unsettled. */
	stopping: () => boolean = () => false,
): Effect.Effect<void, never, any> =>
	Effect.forEach(
		deliveries,
		(delivery) =>
			stopping()
				? Effect.void
				: runEnvelope(queue, jobs, delivery.body, delivery).pipe(
						Effect.flatMap((outcome) =>
							typeof outcome === "string"
								? delivery.ack
								: delivery.retry(
										outcome.retryIn === undefined ? undefined : Duration.millis(outcome.retryIn),
									),
						),
					),
		{ discard: true },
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
