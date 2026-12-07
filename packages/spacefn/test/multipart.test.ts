import { afterEach, describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { Input } from "../src/http/input.ts";
import { safeName, sniffType, Upload } from "../src/http/multipart.ts";
import { Endpoint, routesLayer } from "../src/http/route.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

let dispose: (() => Promise<void>) | undefined;
afterEach(() => dispose?.());

const serve = (limits: Parameters<typeof Input.body>[1]) => {
	const Avatar = Schema.Struct({ name: Schema.String, avatar: Upload });
	const upload = Endpoint.post({ access: "anyone" }).handle(() =>
		Effect.map(Input.body(Avatar, limits), ({ name, avatar }) => ({
			name,
			file: avatar.name,
			type: avatar.type,
			size: avatar.size,
		})),
	);
	const app = HttpRouter.toWebHandler(
		routesLayer([
			{
				path: "/avatar",
				params: [],
				file: "app/routes/avatar.ts",
				module: { default: upload },
			},
		]).pipe(Layer.provide(HttpServer.layerServices)),
		{ disableLogger: true },
	);
	dispose = app.dispose;
	return async (form: FormData) => {
		const response = await app.handler(
			new Request("http://app.test/avatar", { method: "POST", body: form }),
		);
		return { status: response.status, body: await response.json() };
	};
};

const formWith = (...files: File[]) => {
	const form = new FormData();
	form.set("name", "ada");
	for (const file of files) form.append("avatar", file);
	return form;
};

describe("multipart bodies", () => {
	it("decodes fields and files, trusting the bytes over the claimed type", async () => {
		const send = serve({ types: ["image/png"] });
		const result = await send(formWith(new File([PNG], "me.png", { type: "text/plain" })));
		expect(result).toEqual({
			status: 200,
			body: { name: "ada", file: "me.png", type: "image/png", size: 12 },
		});
	});

	it("does not keep a claimed type the bytes should prove and don't", async () => {
		const send = serve({});
		const types = [];
		for (const type of ["image/png", "text/csv"])
			types.push((await send(formWith(new File(["<script>"], "x", { type })))).body.type);
		expect(types).toEqual(["application/octet-stream", "text/csv"]);
	});

	it("refuses a file whose bytes are not an accepted type with 415", async () => {
		const send = serve({ types: ["image/png"] });
		const result = await send(formWith(new File(["<svg/>"], "me.png", { type: "image/png" })));
		expect(result.status).toBe(415);
	});

	it("enforces the number of fields and a text field's length", async () => {
		const png = new File([PNG], "me.png");
		const extra = formWith(png);
		extra.append("more", "1");
		expect((await serve({ maxFields: 2 })(extra)).body).toEqual({
			error: "BadRequest",
			message: "Too many fields (at most 2)",
		});
		expect((await serve({ maxFields: 3 })(extra)).status).toBe(200);
		expect((await serve({ maxFieldBytes: 2 })(formWith(png))).status).toBe(413);
	});

	it("enforces file size, file count and body size", async () => {
		expect((await serve({ maxFileBytes: 4 })(formWith(new File([PNG], "a.png")))).status).toBe(413);
		const two = formWith(new File([PNG], "a.png"), new File([PNG], "b.png"));
		expect((await serve({ maxFiles: 1 })(two)).status).toBe(400);
		expect(
			(await serve({ maxBytes: 64 })(formWith(new File([new Uint8Array(200)], "big.bin")))).status,
		).toBe(413);
		// By default the body may hold one largest file, not maxFiles of them.
		const big = formWith(new File([new Uint8Array(3 * 1024 * 1024)], "a.bin"));
		expect((await serve({ maxFileBytes: 1024 * 1024, maxFiles: 10 })(big)).status).toBe(413);
	});

	it("answers a missing file field with 400", async () => {
		const form = new FormData();
		form.set("name", "ada");
		expect((await serve({})(form)).status).toBe(400);
	});
});

describe("safeName", () => {
	it("keeps the last part of the uploader's name, without what a path or header can't take", () => {
		expect(safeName("../../etc/passwd\r\n.html")).toBe("passwd.html");
		expect(safeName("C:\\Users\\ada\\photo.png")).toBe("photo.png");
		expect(safeName(new File([], ".htaccess"))).toBe("htaccess");
		expect(safeName("a\u0000b<c>.txt")).toBe("abc.txt");
		expect(safeName("../..")).toBe("file");
		expect(safeName("x".repeat(300))).toHaveLength(255);
		expect(Upload.safeName("résumé final.pdf")).toBe("résumé final.pdf");
	});
});

describe("sniffType", () => {
	it("recognises common formats by their first bytes", () => {
		expect(sniffType(PNG)).toBe("image/png");
		expect(sniffType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
		expect(sniffType(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
		expect(sniffType(new TextEncoder().encode("hello"))).toBeUndefined();
	});
});
