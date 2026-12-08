import { Clock, Duration, Effect, Option, Schema } from "effect";
import type { SqlError } from "effect/sql";

import { Class } from "../../db/model/model.ts";
import { makeQuery, sqlFor, type Paginated } from "../../db/model/query.ts";
import type { ModelLike } from "../../db/model/relation.ts";
import type { DurationInput } from "../../duration.ts";
import { Bus, topicOf } from "../../services/bus.ts";
import type { RecipientModel, RowDb, StoredData } from "../notification.ts";
import { recipientOf, topic } from "../topic.ts";

/** The table the `database` Delivery writes, in the Recipient Model's database. */
export const TABLE = "notifications";

/** A stored notification, in the Kit bell's item shape. */
export interface StoredNotification extends StoredData {
	readonly id: string;
	/** The Notification's tag, such as `InvoicePaid`. */
	readonly type: string;
	/** When it was stored, in epoch milliseconds. */
	readonly at: number;
	readonly read: boolean;
}

interface Row {
	readonly id: string;
	readonly type: string;
	readonly data: string;
	readonly read_at: number | bigint | null;
	readonly created_at: number | bigint;
}

const sqlOf = (to: object) => sqlFor(to.constructor as unknown as ModelLike);

/** The Recipient's open bells run again; a lost notice only delays them. */
const tell = (to: object) =>
	Effect.gen(function* () {
		const bus = yield* Effect.serviceOption(Bus);
		if (Option.isNone(bus)) return;
		yield* bus.value
			.publish(topicOf(topic(to)), "")
			.pipe(
				Effect.catchCause((cause) => Effect.logWarning("Notifications: bells not told", cause)),
			);
	});

/**
 * Stores a notification for `to`, keyed by its id, so a Job that runs again
 * stores it once.
 */
export const store = (
	to: object,
	id: string,
	type: string,
	data: StoredData,
): Effect.Effect<void, SqlError.SqlError, any> =>
	Effect.gen(function* () {
		const sql = yield* sqlOf(to);
		const recipient = recipientOf(to);
		const now = yield* Clock.currentTimeMillis;
		const json = JSON.stringify({
			title: data.title,
			...(data.body === undefined ? {} : { body: data.body }),
			...(data.href === undefined ? {} : { href: data.href }),
			...(data.icon === undefined ? {} : { icon: data.icon }),
		});
		yield* sql`INSERT INTO ${sql(TABLE)} (id, recipient_type, recipient_id, type, data, read_at, created_at)
			VALUES (${id}, ${recipient.type}, ${recipient.id}, ${type}, ${json}, ${null}, ${now})
			ON CONFLICT (id) DO NOTHING`;
		yield* tell(to);
	});

const toStored = (row: Row): StoredNotification => {
	const data = JSON.parse(row.data) as StoredData;
	return {
		id: row.id,
		type: row.type,
		title: data.title,
		...(data.body === undefined ? {} : { body: data.body }),
		...(data.href === undefined ? {} : { href: data.href }),
		...(data.icon === undefined ? {} : { icon: data.icon }),
		at: Number(row.created_at),
		read: row.read_at !== null,
	};
};

/** The notifications table as a Model, one per database class, so `list` can `paginate`. */
const rowModels = new WeakMap<object, ModelLike>();
const rowModel = (db: object): ModelLike => {
	const known = rowModels.get(db);
	if (known) return known;
	const made = (Class as (identifier: string) => (fields: object, options: object) => ModelLike)(
		"Notification",
	)(
		{
			id: Schema.String,
			recipientType: Schema.String,
			recipientId: Schema.String,
			type: Schema.String,
			data: Schema.String,
			// A big integer: a number, a bigint or a string, by driver.
			readAt: Schema.Unknown,
			createdAt: Schema.Unknown,
		},
		{ table: TABLE, db },
	);
	rowModels.set(db, made);
	return made;
};

export interface ListOptions {
	/** The page, from 1. */
	readonly page: number;
	readonly perPage: number;
}

/**
 * One page of all of `to`'s notifications, read or not, newest first, with the
 * count of them all: the bell's "see all" page.
 */
export const list = <T extends object>(
	to: T,
	options: ListOptions,
): Effect.Effect<Paginated<StoredNotification>, SqlError.SqlError, RowDb<T>> =>
	Effect.gen(function* () {
		const model = rowModel((to.constructor as unknown as ModelLike).db);
		const { type, id } = recipientOf(to);
		const columns = (model as unknown as { columns: Record<string, any> }).columns;
		const page = yield* makeQuery<ModelLike, Record<string, unknown>, never>(model)
			.where(columns.recipientType.eq(type), columns.recipientId.eq(id))
			.orderBy(columns.createdAt.desc(), columns.id.desc())
			.paginate(options);
		return {
			...page,
			rows: page.rows.map((row) =>
				toStored({
					id: row.id,
					type: row.type,
					data: row.data,
					read_at: row.readAt,
					created_at: row.createdAt,
				} as Row),
			),
		};
	}) as never;

/** `to`'s unread notifications, newest first. */
export const unread = <T extends object>(
	to: T,
): Effect.Effect<readonly StoredNotification[], SqlError.SqlError, RowDb<T>> =>
	Effect.gen(function* () {
		const sql = yield* sqlOf(to);
		const { type, id } = recipientOf(to);
		const rows = yield* sql<Row>`SELECT id, type, data, read_at, created_at FROM ${sql(TABLE)}
			WHERE recipient_type = ${type} AND recipient_id = ${id} AND read_at IS NULL
			ORDER BY created_at DESC, id DESC`;
		return rows.map(toStored);
	}) as never;

/** Marks one of `to`'s notifications read. Another Recipient's id changes nothing. */
export const markRead = <T extends object>(
	to: T,
	id: string,
): Effect.Effect<void, SqlError.SqlError, RowDb<T>> =>
	Effect.gen(function* () {
		const sql = yield* sqlOf(to);
		const recipient = recipientOf(to);
		const now = yield* Clock.currentTimeMillis;
		yield* sql`UPDATE ${sql(TABLE)} SET read_at = ${now}
			WHERE id = ${id} AND recipient_type = ${recipient.type} AND recipient_id = ${recipient.id} AND read_at IS NULL`;
		yield* tell(to);
	}) as never;

/** Marks all of `to`'s notifications read. */
export const markAllRead = <T extends object>(
	to: T,
): Effect.Effect<void, SqlError.SqlError, RowDb<T>> =>
	Effect.gen(function* () {
		const sql = yield* sqlOf(to);
		const recipient = recipientOf(to);
		const now = yield* Clock.currentTimeMillis;
		yield* sql`UPDATE ${sql(TABLE)} SET read_at = ${now}
			WHERE recipient_type = ${recipient.type} AND recipient_id = ${recipient.id} AND read_at IS NULL`;
		yield* tell(to);
	}) as never;

export interface PruneOptions {
	/** Read notifications older than this are deleted: `"30 days"`. */
	readonly olderThan: DurationInput;
}

/**
 * Deletes the read notifications of `recipients`' Model stored more than
 * `olderThan` ago. Unread ones stay. The app schedules it.
 */
export const prune = <M extends RecipientModel>(
	recipients: M,
	options: PruneOptions,
): Effect.Effect<void, SqlError.SqlError, RowDb<InstanceType<M>>> =>
	Effect.gen(function* () {
		const sql = yield* sqlFor(recipients as unknown as ModelLike);
		const before =
			(yield* Clock.currentTimeMillis) -
			Duration.toMillis(Duration.fromInputUnsafe(options.olderThan));
		yield* sql`DELETE FROM ${sql(TABLE)}
			WHERE recipient_type = ${recipients.identifier} AND read_at IS NOT NULL AND created_at < ${before}`;
	}) as never;
