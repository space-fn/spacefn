import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { bucketLayer } from "../../src/bun/blob.ts";
import { inboxRoute } from "../../src/http/inbox-route.ts";
import { sendTestMail } from "../../src/observe/dashboard.ts";
import { Observe } from "../../src/observe/resource.ts";
import { ObserveRuntime } from "../../src/observe/service.ts";
import { INFRA } from "../../src/resource.ts";
import { MailDriver, Inbox } from "../../src/services/mail/index.ts";
import { dir } from "../bun/helpers.ts";

const observe = Observe.make("observe", { access: "authenticated" });
const runtime = (dev: boolean) =>
	Layer.mergeAll(
		ConfigProvider.layer(
			ConfigProvider.fromUnknown({ SPACE_DEV_APP_URL: "http://localhost:5173" }),
		),
		Layer.succeed(ObserveRuntime, {
			info: observe[INFRA],
			access: observe.access,
			connection: undefined as never,
			store: undefined as never,
			token: undefined,
			dev,
			platform: "bun",
		}),
	);

const Support = Inbox.make("support", {
	domain: "in.example.com",
	addresses: ["help@in.example.com"],
});

const mail = { from: "ada@example.org", subject: "Hello", text: "Hi <there>" };

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("Observe's test mail", () => {
	it.effect("goes to the App's Inbox and says what the handler did", () =>
		Effect.gen(function* () {
			let got: { subject: string; text: string | undefined; from: string } | undefined;
			const handler = Support.handle((received) =>
				Effect.sync(() => {
					got = { subject: received.subject, text: received.text, from: received.from };
				}),
			);
			const app = HttpRouter.toWebHandler(
				Layer.effectDiscard(inboxRoute([handler], { dev: true })).pipe(
					HttpRouter.provideRequest(
						Layer.merge(bucketLayer(join(dir, "test-mail")), MailDriver.memory),
					),
					Layer.provide(HttpServer.layerServices),
				),
				{ disableLogger: true },
			);
			yield* Effect.addFinalizer(() => Effect.promise(() => app.dispose()));
			vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
				app.handler(new Request(url, init)),
			);
			const handled = yield* sendTestMail({ to: "help@in.example.com", ...mail });
			expect(handled).toMatch(/^Handled/);
			expect(got).toEqual({ subject: "Hello", text: "Hi <there>", from: "ada@example.org" });
			expect(yield* sendTestMail({ to: "sales@in.example.com", ...mail })).toBe(
				"Rejected: No such address",
			);
		}).pipe(Effect.scoped, Effect.provide(runtime(true))),
	);

	it.effect("is only sent in space dev, and says when the App doesn't answer", () =>
		Effect.gen(function* () {
			const to = { to: "help@in.example.com", ...mail };
			expect(yield* sendTestMail(to).pipe(Effect.provide(runtime(false)))).toMatch(/only sent/);
			vi.stubGlobal("fetch", () => Promise.reject(new Error("ECONNREFUSED")));
			expect(yield* sendTestMail(to).pipe(Effect.provide(runtime(true)))).toBe(
				"The App at http://localhost:5173 didn't answer.",
			);
		}),
	);
});
