// Browser-safe: an `api.ts`'s `refreshOn` names these, and the browser imports `api.ts`.
import { eventTopic, liveTopic, type LiveTopic } from "../services/bus.ts";
import type { EventTag } from "../ui/access.ts";

/** A topic's key: a value, or a row, which stands for its primary key. */
export type TopicKey = string | number | bigint | object;

/** @internal The text of a topic's key: a row is its primary key. */
export const keyOf = (key: TopicKey): string => {
	if (typeof key !== "object") return String(key);
	const primaryKey = (key.constructor as { readonly primaryKey?: unknown }).primaryKey;
	if (typeof primaryKey !== "string")
		throw new Error("Event.topic: a key is a string, a number or a Model's row");
	return String((key as Record<string, unknown>)[primaryKey]);
};

/** @internal The Bus topic an Event's dispatch publishes to for one key. */
export const keyedEventTopic = (tag: string, key: TopicKey): string =>
	`${eventTopic(tag)}:${keyOf(key)}`;

/** What `Event.topic` takes: an Event with a `topic` field, or the tag of one. */
interface KeyedEvent<K> {
	readonly tag: string;
	readonly "~spacefn/topicKey"?: K;
}

/**
 * The topic of an Event's dispatches for one value of its `topic` field: a
 * live Query with `refreshOn: ({ payload }) => [Event.topic(IssuesChanged, payload.workspace)]`
 * runs again only when an `IssuesChanged` for that workspace is dispatched.
 * For a `Model.ref` field the key is the row or its primary key. The tag,
 * `Event.topic("IssuesChanged", …)`, keeps the Event's code out of the browser.
 */
export function topic<K>(event: KeyedEvent<K>, key: K): LiveTopic;
export function topic(event: EventTag, key: TopicKey): LiveTopic;
export function topic(event: { readonly tag: string } | string, key: TopicKey): LiveTopic {
	return liveTopic(keyedEventTopic(typeof event === "string" ? event : event.tag, key));
}
