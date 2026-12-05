import { Effect, Schema } from "effect";
import { Html as EffectHtml } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { describe, expect, it } from "vitest";

import * as Ui from "../../src/kit/builders.ts";
import {
	bubble,
	bubbleGroup,
	composer,
	marker,
	message,
	messageScroller,
} from "../../src/kit/html.ts";

const NOW = Date.parse("2026-12-05T12:00:00Z");

const Chat = Schema.Struct({ draft: Schema.String, log: Schema.String });

/** A Page with a conversation and a composer, its log showing what it was sent. */
const Conversation = EffectHtml.component({
	name: "Conversation",
	model: Chat,
	message: Chat,
}).make({
	init: () => ({ draft: "", log: "none" }),
	update: (_, next) => next,
	view: (h, model) =>
		h.div.children(
			h.output.children(model.log),
			Ui.messageScroller(h, {
				label: "Chat",
				onLoadOlder: () => ({ ...model, log: "older" }),
			}).children(Ui.message(h, { author: "Ada", body: "Hi" })),
			Ui.composer(h, {
				value: model.draft,
				onInput: (draft) => ({ ...model, draft }),
				onSend: (text) => ({ draft: "", log: `sent:${text}` }),
			}),
		),
});

const scene = (f: (s: HtmlScene.Steps<typeof Conversation>) => unknown) =>
	Effect.gen(function* () {
		f(yield* HtmlScene.make(Conversation, {} as never));
	}).pipe(Effect.scoped, Effect.runSync);

describe("a message", () => {
	it("shows who wrote it, when, and what it says", () => {
		const out = message({
			author: "Ada",
			avatar: { fallback: "AL" },
			at: NOW - 5 * 60_000,
			now: NOW,
			body: "Hello",
			actions: "Reply",
		}).toString();
		expect(out).toMatch(/^<article class="ui-message">/);
		expect(out).toContain('<span class="ui-avatar" data-size="sm">');
		expect(out).toContain('<span class="ui-message-author">Ada</span>');
		expect(out).toContain(">5 minutes ago</time>");
		expect(out).toContain('<div class="ui-message-actions">Reply</div>');
		expect(out).toContain('<div class="ui-message-body">Hello</div>');
	});

	it("takes a time of your own, and sits at the end when it's the reader's", () => {
		const out = message({ time: "9:41", side: "own", body: "Yes" }).toString();
		expect(out).toContain('data-side="own"');
		expect(out).toContain('<span class="ui-message-time">9:41</span>');
		expect(out).not.toContain("ui-message-author");
	});
});

describe("a bubble", () => {
	it("marks its side and tone, leaving neutral plain", () => {
		expect(bubble({ side: "own", tone: "destructive" }).toString()).toBe(
			'<div class="ui-bubble" data-side="own" data-tone="destructive"></div>',
		);
		expect(bubble({ tone: "neutral" }).toString()).toBe('<div class="ui-bubble"></div>');
	});

	it("groups a sender's bubbles on one side", () => {
		const out = bubbleGroup({ label: "Ada" }, bubble({}, "One"), bubble({}, "Two")).toString();
		expect(out).toMatch(
			/^<div class="ui-bubble-group" role="group" aria-label="Ada" data-side="other">/,
		);
		expect(out.match(/class="ui-bubble"/g)).toHaveLength(2);
	});
});

describe("a marker", () => {
	it("is a date with rules by default, or a quiet note", () => {
		expect(marker({}, "Today").toString()).toBe(
			'<div class="ui-marker" role="note" data-variant="date">Today</div>',
		);
		expect(marker({ variant: "note", icon: "clock" }, "Ada joined").toString()).toContain(
			'data-variant="note"><svg',
		);
	});
});

describe("a message scroller", () => {
	it("is a labelled log with a latest button, and an older button when asked", () => {
		const out = messageScroller({ label: "Chat with Ada" }).toString();
		expect(out).toContain('role="log" aria-label="Chat with Ada" tabindex="0"');
		expect(out).toContain('aria-label="Jump to latest"');
		expect(out).not.toContain("ui-message-scroller-older");
		const older = messageScroller({ older: true, loading: true }).toString();
		expect(older).toContain("Load older messages");
		expect(older).toMatch(/ui-message-scroller-older"[^>]*disabled[^>]*aria-busy="true"/);
	});

	it("sends a Page onLoadOlder from its older button", () =>
		scene((s) =>
			s
				.click(HtmlLocator.role("button", { name: "Load older messages" }))
				.expect(HtmlLocator.role("status"))
				.toHaveText("older"),
		));
});

describe("a composer", () => {
	it("is a form with a growing field and a send button", () => {
		const out = composer({ attach: "Attach" }).toString();
		expect(out).toMatch(/^<form class="ui-composer">/);
		expect(out).toContain('<div class="ui-composer-attach">Attach</div>');
		expect(out).toMatch(/<textarea class="ui-textarea ui-composer-input" name="message"/);
		expect(out).toContain("data-auto-grow");
		expect(out).toContain('style="--ui-rows: 1; --ui-max-rows: 6"');
		expect(out).toContain('enterkeyhint="send"');
		expect(out).toContain('<button class="ui-button ui-composer-send" type="submit"');
	});

	it("sends a Page the trimmed text, never an empty one", () =>
		scene((s) =>
			s
				.submit(HtmlLocator.label("Message"))
				.expectIgnored()
				.expect(HtmlLocator.role("status"))
				.toHaveText("none")
				.type(HtmlLocator.label("Message"), "  hello  ")
				.submit(HtmlLocator.label("Message"))
				.expect(HtmlLocator.role("status"))
				.toHaveText("sent:hello")
				.expect(HtmlLocator.label("Message"))
				.toHaveValue(""),
		));
});
