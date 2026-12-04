import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import { Api } from "../src/http/api.ts";
import { RPC_PATH } from "../src/ui/api.ts";
import { Command } from "../src/ui/define.ts";
import { serve } from "./serve.ts";

const Email = Schema.String.check(
	Schema.isPattern(/^[^@\s]+@[^@\s]+$/, { message: "Not an email" }),
);

const SignUp = Command.make("SignUp", {
	payload: {
		name: Schema.NonEmptyString,
		email: Email,
		nickname: Schema.optionalKey(Schema.String),
	},
	access: "anyone",
	precheck: true,
});

let ran = 0;
const server = Api.handle({
	SignUp: {
		handle: () =>
			Effect.sync(() => {
				ran++;
			}),
		precheck: ({ email }: { readonly email?: string }) =>
			Effect.succeed(email === "ada@example.com" ? { email: ["Taken"] } : {}),
	},
});

const precheck = async (payload: unknown) => {
	await using app = serve(
		{ api: [{ file: "app/api.server.ts", shared: { SignUp }, server: { default: server } }] },
		Layer.empty,
	);
	const response = await app.fetch(RPC_PATH, {
		method: "POST",
		headers: { origin: "http://app.test", "content-type": "application/ndjson" },
		body: `${JSON.stringify({ _tag: "Request", id: "1", tag: "SignUp.precheck", payload, headers: [] })}\n`,
	});
	return (JSON.parse((await response.text()).trim().split("\n")[0]!) as { exit: unknown }).exit;
};

describe("a Command's precheck", () => {
	it("checks the fields it is sent, by schema then on the server, and never runs the Command", async () => {
		expect(await precheck({ email: "ada@example.com" })).toMatchObject({
			_tag: "Success",
			value: { email: ["Taken"] },
		});
		expect(await precheck({ email: "bob@example.com", name: "" })).toMatchObject({
			_tag: "Success",
			value: { email: [], name: [expect.any(String)] },
		});
		expect(await precheck({ email: "nope" })).toMatchObject({
			_tag: "Success",
			value: { email: ["Not an email"] },
		});
		expect(ran).toBe(0);
	});
});
