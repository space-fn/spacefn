import { Effect, Layer, ManagedRuntime } from "effect";
import { Auth, Env, Job } from "spacefn";
import { MailOutbox, memoryServices, QueueInbox, testApp, testDb, testEnv } from "spacefn/testing";
import { afterEach, describe, expect, it } from "vitest";

import { AppUrl, AuthMail, AuthSecret } from "#infra/auth.ts";
import PlatformDb from "#space/db/platform.ts";
import { manifest } from "#space/manifest.ts";

import { CurrentUser, ForgotPassword, ResetPassword, SignIn, SignOut, SignUp } from "./api.ts";
import { SendPasswordReset, SendVerification } from "./jobs.ts";
import { User } from "./models.ts";

const PASSWORD = "correct horse battery";

const services = Layer.mergeAll(
	Auth.session({ user: User, secure: false }),
	AuthMail.layer,
	Env.layer(AuthSecret, AppUrl).pipe(
		Layer.provide(testEnv({ AUTH_SECRET: "a-test-secret-that-is-long-enough!" })),
	),
).pipe(Layer.provideMerge(Layer.merge(testDb(PlatformDb), memoryServices)));

const runtimes: ManagedRuntime.ManagedRuntime<unknown, unknown>[] = [];
afterEach(() => Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose())));

/** The app, and a browser with a cookie jar. The test shares the app's services, to run its Jobs. */
const browser = async () => {
	const runtime = ManagedRuntime.make(services);
	runtimes.push(runtime as never);
	const app = testApp(manifest, Layer.succeedContext(await runtime.context()));
	let cookie = "";
	const remember = (response: Response) => {
		const set = response.headers.get("set-cookie");
		if (set) cookie = set.split(";")[0]!;
		return response;
	};
	/** A page's query or command, as the browser calls it; the answer's text. */
	const call = async (service: { readonly key: string }, payload: unknown = {}) =>
		remember(
			await app.fetch("/__space/rpc", {
				method: "POST",
				headers: { origin: "http://app.test", "content-type": "application/ndjson", cookie },
				body: `${JSON.stringify({ _tag: "Request", id: "1", tag: service.key, payload, headers: [] })}\n`,
			}),
		).text();
	const visit = async (path: string) => remember(await app.fetch(path, { headers: { cookie } }));
	/** Runs the queued auth mail Jobs; the links in the mail they sent. */
	const runMailJobs = () =>
		runtime.runPromise(
			Effect.gen(function* () {
				const bodies = yield* (yield* QueueInbox).take("auth-mail");
				for (const [i, body] of bodies.entries())
					expect(
						yield* Job.runEnvelope("auth-mail", [SendVerification, SendPasswordReset], body, {
							id: String(i),
							attempts: 1,
						}),
					).toBe("done");
				const sent = yield* (yield* MailOutbox).sent;
				return sent.map((mail) => /href="([^"]+)"/.exec(mail.html)![1]!);
			}) as Effect.Effect<string[]>,
		);
	return { app, call, visit, runMailJobs, signOut: () => (cookie = "") };
};

const signUp = { name: "Ada", email: "Ada@Example.com", password: PASSWORD };

describe("users", () => {
	it("signs up, out and back in", async () => {
		const { call, signOut } = await browser();
		expect(await call(SignUp, signUp)).toContain('"Success"');
		expect(await call(CurrentUser)).toContain('"email":"ada@example.com"');
		expect(await call(SignUp, signUp)).toContain('"_tag":"Conflict"');

		await call(SignOut);
		expect(await call(CurrentUser)).toContain('"value":null');
		signOut();
		expect(await call(SignIn, { email: "ada@example.com", password: "wrong password!" })).toContain(
			'"_tag":"Unauthorized"',
		);
		expect(await call(SignIn, { email: "nobody@example.com", password: PASSWORD })).toContain(
			'"_tag":"Unauthorized"',
		);
		expect(await call(SignIn, { email: " ADA@example.com", password: PASSWORD })).toContain(
			'"Success"',
		);
		expect(await call(CurrentUser)).toContain('"name":"Ada"');
	});

	it("refuses a short password", async () => {
		const { call } = await browser();
		expect(await call(SignUp, { ...signUp, password: "short" })).toContain('"_tag":"BadRequest"');
	});

	it("verifies an email with the mailed link", async () => {
		const { visit, call, runMailJobs } = await browser();
		await call(SignUp, signUp);
		const [link] = await runMailJobs();
		expect(link).toMatch(/^http:\/\/localhost:3000\/verify-email\//);
		const path = new URL(link!).pathname;
		expect((await visit(`${path}x`)).status).toBe(400);
		const verified = await visit(path);
		expect(verified.status).toBe(303);
		expect(verified.headers.get("location")).toBe("/");
	});

	it("resets a password once with the mailed link", async () => {
		const { call, runMailJobs, signOut } = await browser();
		await call(SignUp, signUp);
		await runMailJobs();
		signOut();
		expect(await call(ForgotPassword, { email: "nobody@example.com" })).toContain('"Success"');
		expect(await call(ForgotPassword, { email: "ada@example.com" })).toContain('"Success"');
		const links = await runMailJobs();
		const token = links.at(-1)!.split("/reset-password/")[1]!;

		const password = "a brand new password";
		expect(await call(ResetPassword, { token, password })).toContain('"Success"');
		expect(await call(CurrentUser)).toContain('"name":"Ada"');
		expect(await call(ResetPassword, { token, password: "yet another password" })).toContain(
			'"_tag":"BadRequest"',
		);
		signOut();
		expect(await call(SignIn, { email: "ada@example.com", password: PASSWORD })).toContain(
			'"_tag":"Unauthorized"',
		);
		expect(await call(SignIn, { email: "ada@example.com", password })).toContain('"Success"');
	});
});
