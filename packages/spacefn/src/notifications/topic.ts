// Browser-safe: an `api.ts`'s `refreshOn` names these, and the browser imports `api.ts`.
import { liveTopic, type LiveTopic } from "../services/bus.ts";

/** What a Recipient row's Model gives: its identifier and the field that keys a row. */
interface RecipientModelLike {
	readonly identifier: string;
	readonly primaryKey: string;
}

/** @internal Where a Recipient's notifications are filed: its Model and its key, as text. */
export const recipientOf = (to: object): { readonly type: string; readonly id: string } => {
	const model = to.constructor as unknown as RecipientModelLike;
	return {
		type: model.identifier,
		id: String((to as Record<string, unknown>)[model.primaryKey]),
	};
};

/**
 * The topic a Recipient's stored notifications change on: a live Query with
 * `refreshOn: ({ user }) => [Notifications.topic(user)]` runs again for that
 * Recipient only, when one is stored or read.
 */
export const topic = (to: object): LiveTopic => {
	const { type, id } = recipientOf(to);
	return liveTopic(`notifications:${type}:${id}`);
};
