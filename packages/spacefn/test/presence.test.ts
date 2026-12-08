import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Schema, Scope, Stream } from "effect";

import { channelInfo, type PresenceMessage } from "../src/realtime/channel.ts";
import { applyPresence, presence, presenceMessages } from "../src/realtime/presence.ts";
import { channelMessages } from "../src/realtime/subscribe.ts";
import { Bus, type PresenceSignal } from "../src/services/bus.ts";
import { keepMembers, Page } from "../src/ui/page.ts";

const RoomPresence = presence("rooms/:id", {
	access: "authenticated",
	member: (user) => ({ name: (user as { readonly name: string }).name }),
});

const join = (conn: string, name: string): PresenceSignal => ({
	_tag: "Join",
	conn,
	member: JSON.stringify({ name }),
});
const leave = (conn: string, name: string): PresenceSignal => ({
	_tag: "Leave",
	conn,
	member: JSON.stringify({ name }),
});

describe("Bus.join", () => {
	it.effect("syncs who is there, then signals each connection joining and leaving", () =>
		Effect.gen(function* () {
			const bus = yield* Bus;
			const ann = yield* Scope.make();
			yield* bus.join("room", '"ann"').pipe(Scope.provide(ann));
			const signals = yield* bus.join("room", '"bob"');
			const seen = yield* Effect.forkChild(Stream.runCollect(Stream.take(signals, 3)));
			yield* Effect.yieldNow;
			yield* Scope.close(ann, Effect.void as never);
			const [sync, joined, left] = yield* Fiber.join(seen);
			expect(sync).toMatchObject({ _tag: "Sync" });
			expect(
				(sync as { readonly entries: readonly { member: string }[] }).entries
					.map((e) => e.member)
					.sort(),
			).toEqual(['"ann"', '"bob"']);
			// Its own join comes back too, after the Sync that has it.
			expect(joined).toMatchObject({ _tag: "Join", member: '"bob"' });
			expect(left).toMatchObject({ _tag: "Leave", member: '"ann"' });
		}).pipe(Effect.scoped, Effect.provide(Bus.memory)),
	);
});

describe("presenceMessages", () => {
	it.effect("shows one user's connections as one member", () =>
		Effect.gen(function* () {
			const signals = Stream.make<PresenceSignal[]>(
				{ _tag: "Sync", entries: [{ conn: "a1", member: '{"name":"ann"}' }] },
				join("a2", "ann"),
				join("b1", "bob"),
				leave("a1", "ann"),
				leave("a2", "ann"),
				join("b1", "bob"),
			);
			const messages = yield* Stream.runCollect(presenceMessages("rooms/:id", signals));
			expect(messages).toEqual([
				{ _tag: "Here", channel: "rooms/:id", members: [{ name: "ann" }] },
				{ _tag: "Joining", channel: "rooms/:id", member: { name: "bob" } },
				{ _tag: "Leaving", channel: "rooms/:id", member: { name: "ann" } },
			]);
		}),
	);

	it("keeps a member list from them", () => {
		const channel = "rooms/:id";
		let members: ReadonlyArray<{ readonly name: string }> = [];
		const apply = (message: PresenceMessage<{ readonly name: string }>) =>
			(members = applyPresence(members, message));
		apply({ _tag: "Here", channel, members: [{ name: "ann" }] });
		apply({ _tag: "Joining", channel, member: { name: "bob" } });
		apply({ _tag: "Leaving", channel, member: { name: "ann" } });
		expect(members).toEqual([{ name: "bob" }]);
	});
});

describe("a Presence Channel", () => {
	it.effect("joins its subscriber as their member, beside its broadcasts", () =>
		Effect.gen(function* () {
			const info = channelInfo(RoomPresence)!;
			const params = { id: "1" };
			const other = yield* Scope.make();
			yield* channelMessages(info, params, { name: "bob" } as never).pipe(Scope.provide(other));
			const mine = yield* channelMessages(info, params, { name: "ann" } as never);
			const seen = yield* Effect.forkChild(Stream.runCollect(Stream.take(mine, 2)));
			yield* Effect.yieldNow;
			yield* Scope.close(other, Effect.void as never);
			const [here, leaving] = [...(yield* Fiber.join(seen))].map((json) => JSON.parse(json));
			expect(here._tag).toBe("Here");
			expect(here.members.map((m: { name: string }) => m.name).sort()).toEqual(["ann", "bob"]);
			expect(leaving).toEqual({ _tag: "Leaving", channel: "rooms/:id", member: { name: "bob" } });
		}).pipe(Effect.scoped, Effect.provide(Bus.memory)),
	);
});

describe("a Page's members", () => {
	// effect/ui's `$`: `combine` folds the Model through each update.
	const $ = (model: unknown, message: unknown) => {
		const self = {
			model,
			combine: (...updates: Array<(s: unknown, m: unknown) => unknown>) =>
				updates.reduce((next, update) => update({ ...self, model: next }, message), model),
		};
		return self;
	};
	const run = (update: Parameters<typeof keepMembers>[1], model: unknown, message: unknown) =>
		keepMembers("rooms/:id", update)($(model, message) as never, message);

	it("updates them before the Page's own update", () => {
		const seen: unknown[] = [];
		const update = (s: { readonly model: unknown }, _message: unknown) => {
			seen.push((s.model as { members: unknown }).members);
			return s.model;
		};
		const joining = { _tag: "Joining", channel: "rooms/:id", member: { name: "bob" } };
		expect(run(update as never, { members: [{ name: "ann" }], typing: false }, joining)).toEqual({
			members: [{ name: "ann" }, { name: "bob" }],
			typing: false,
		});
		expect(seen).toEqual([[{ name: "ann" }, { name: "bob" }]]);
	});

	it("leaves an update by tag without one for them, and other Channels' messages, alone", () => {
		const model = { members: [] };
		const here = { _tag: "Here", channel: "rooms/:id", members: [{ name: "ann" }] };
		expect(run({}, model, here)).toEqual({ members: [{ name: "ann" }] });
		const elsewhere = { ...here, channel: "lobby" };
		expect(run({}, model, elsewhere)).toBe(model);
	});
});

describe("Page.channel with a Presence Channel", () => {
	it("asks the Model for members, and gives update their messages", () => {
		const page = Page.model(Schema.Struct({ members: RoomPresence.members }))
			.channel(RoomPresence, () => ({ id: "1" }))
			.make({
				init: () => ({ members: [] }),
				update: ($, message) => {
					switch (message._tag) {
						case "Joining":
							return { members: [...$.model.members, message.member] };
						default:
							return $.model;
					}
				},
				view: (h, model) => h.p(`${model.members.length} here`),
			});
		expect(page).toBeDefined();
		// @ts-expect-error The Model has no members.
		Page.model(Schema.Struct({})).channel(RoomPresence, () => ({ id: "1" }));
		expect(() =>
			Page.channel(RoomPresence as never, () => ({ id: "1" })).channel(
				RoomPresence as never,
				() => ({ id: "2" }),
			),
		).toThrow(/one Presence Channel/);
	});
});
