/**
 * Presence Channels: who is subscribed right now, each shown as what `member`
 * returns for their user. One user in two tabs is one member. Browser-safe.
 *
 * ```ts
 * export const RoomPresence = Channel.presence("rooms/:id", {
 *   access: "authenticated",
 *   member: (user) => ({ id: user.id, name: user.name }),
 * });
 * ```
 */
import { Schema, Stream } from "effect";

import type { PresenceSignal } from "../services/bus.ts";
import type { Access, User } from "../ui/access.ts";
import {
	build,
	type Channel,
	type ParamsOf,
	type PresenceMessage,
	type Transport,
} from "./channel.ts";

/** A Channel whose subscribers see each other. */
export interface PresenceChannel<
	Path extends string = string,
	Member = unknown,
	Messages extends Schema.Top = Schema.Top,
	T extends Transport = Transport,
> extends Channel<Path, Messages, T> {
	/** The member list's Schema, for the Model of a Page that subscribes: `members: RoomPresence.members`. */
	readonly members: Schema.Codec<ReadonlyArray<Member>>;
}

export interface PresenceOptions<
	Path extends string,
	Member,
	Messages extends Schema.Top,
	T extends Transport,
> {
	/**
	 * Who may join, checked once when they do. Members are signed-in users, so
	 * someone signed out is refused even when the Check lets them in.
	 */
	readonly access: Access<ParamsOf<Path>, ParamsOf<Path>>;
	/** What each subscriber is shown as: plain JSON, the same for one user's tabs. */
	readonly member: (user: User) => Member;
	/** What it also broadcasts, as a Channel does; none by default. */
	readonly messages?: Messages;
	/** `"rpc"` (the default) or `"sse"`. */
	readonly transport?: T;
}

/**
 * A Presence Channel at `path`: each subscriber joins, and every subscriber
 * gets `Here` with the members, then `Joining` and `Leaving` as they change.
 */
export const presence = <
	const Path extends string,
	Member,
	Messages extends Schema.Top = typeof Schema.Never,
	T extends Transport = "rpc",
>(
	path: Path,
	options: PresenceOptions<Path, Member, Messages, T>,
): PresenceChannel<Path, Member, Messages, T> =>
	Object.assign(
		build(
			path,
			{
				messages: (options.messages ?? Schema.Never) as Messages,
				access: options.access,
				...(options.transport ? { transport: options.transport } : {}),
			},
			options.member,
		),
		{ members: Schema.Array(Schema.Unknown) as unknown as Schema.Codec<ReadonlyArray<Member>> },
	);

/**
 * @internal The Bus's per-connection signals as members: `Here` first, then a
 * `Joining` for a user's first connection and a `Leaving` for their last.
 */
export const presenceMessages = (
	channel: string,
	signals: Stream.Stream<PresenceSignal>,
): Stream.Stream<PresenceMessage<unknown>> =>
	Stream.suspend(() => {
		const conns = new Map<string, string>();
		const connected = (member: string) => [...conns.values()].includes(member);
		return Stream.flatMap(signals, (signal): Stream.Stream<PresenceMessage<unknown>> => {
			switch (signal._tag) {
				case "Sync": {
					conns.clear();
					for (const { conn, member } of signal.entries) conns.set(conn, member);
					const members = [...new Set(conns.values())].map((json) => JSON.parse(json) as unknown);
					return Stream.make({ _tag: "Here", channel, members });
				}
				case "Join": {
					if (conns.has(signal.conn)) return Stream.empty;
					const known = connected(signal.member);
					conns.set(signal.conn, signal.member);
					return known
						? Stream.empty
						: Stream.make({ _tag: "Joining", channel, member: JSON.parse(signal.member) });
				}
				case "Leave": {
					if (!conns.delete(signal.conn) || connected(signal.member)) return Stream.empty;
					return Stream.make({ _tag: "Leaving", channel, member: JSON.parse(signal.member) });
				}
			}
		});
	});

/** @internal A Page's member list after a Presence message: members are equal when their JSON is. */
export const applyPresence = <Member>(
	members: ReadonlyArray<Member>,
	message: PresenceMessage<Member>,
): ReadonlyArray<Member> => {
	switch (message._tag) {
		case "Here":
			return message.members;
		case "Joining":
			return [...members, message.member];
		case "Leaving": {
			const json = JSON.stringify(message.member);
			return members.filter((member) => JSON.stringify(member) !== json);
		}
	}
};
