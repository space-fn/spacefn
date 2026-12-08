import { describe, expect, it } from "vitest";

import { buildMime } from "../src/services/mail/index.ts";
import { encodeAddress } from "../src/services/mail/mime.ts";

const decode = (lines: string) =>
	new TextDecoder().decode(
		Uint8Array.from(atob(lines.replace(/\r\n/g, "")), (c) => c.charCodeAt(0)),
	);

const date = new Date(Date.UTC(2026, 11, 8, 10, 0, 0));

describe("buildMime", () => {
	it("writes a plain HTML mail with its headers, and no Bcc", () => {
		const raw = buildMime(
			{
				from: "Shop <hello@example.com>",
				to: ["ada@example.com"],
				cc: ["Grace <grace@example.com>"],
				bcc: ["eve@example.com"],
				replyTo: ["support@example.com"],
				subject: "Welcome",
				html: "<p>Hi</p>",
			},
			{ date, messageId: "<1@example.com>" },
		);
		const [head, body] = raw.split("\r\n\r\n");
		expect(head!.split("\r\n")).toEqual([
			"From: Shop <hello@example.com>",
			"To: ada@example.com",
			"Cc: Grace <grace@example.com>",
			"Reply-To: support@example.com",
			"Subject: Welcome",
			"Date: Tue, 08 Dec 2026 10:00:00 +0000",
			"Message-ID: <1@example.com>",
			"MIME-Version: 1.0",
			"Content-Type: text/html; charset=utf-8",
			"Content-Transfer-Encoding: base64",
		]);
		expect(decode(body!)).toBe("<p>Hi</p>");
		expect(raw).not.toContain("eve@example.com");
	});

	it("keeps every line ASCII and at most 76 characters of base64", () => {
		const raw = buildMime({
			from: "hello@example.com",
			to: ["ada@example.com"],
			subject: "Grüße aus Zürich, und noch viel mehr Text, damit der Betreff umbricht 🎉",
			html: `<p>${"ü".repeat(500)}</p>`,
			text: "Hallo",
			attachments: [
				{
					filename: "Rechnung März.pdf",
					content: new Uint8Array(4000),
					contentType: "application/pdf",
				},
			],
		});
		expect(raw).toMatch(/^[\x20-\x7e\r\n]*$/);
		for (const line of raw.split("\r\n")) expect(line.length).toBeLessThanOrEqual(78);
		expect(raw).not.toMatch(/[^\r]\n/);
	});

	it("encodes a subject that isn't ASCII as words that decode back to it", () => {
		const subject = "Grüße 🎉 ".repeat(8).trim();
		const raw = buildMime({ from: "a@example.com", to: ["b@example.com"], subject, html: "" });
		const header = /^Subject: (.*?)\r\n(?! )/ms.exec(raw)![1]!;
		const words = [...header.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => decode(m[1]!));
		expect(words.join("")).toBe(subject);
		for (const word of header.split("\r\n "))
			expect(word.replace(/^Subject: /, "").length).toBeLessThanOrEqual(75);
	});

	it("nests text and HTML in a multipart/mixed with the attachments", () => {
		const raw = buildMime({
			from: "a@example.com",
			to: ["b@example.com"],
			subject: "Invoice",
			html: "<p>Paid</p>",
			text: "Paid",
			attachments: [
				{
					filename: "invoice.pdf",
					content: new TextEncoder().encode("%PDF"),
					contentType: "application/pdf",
				},
				{
					filename: 'naïve "notes".txt',
					content: new TextEncoder().encode("hi"),
					contentType: "text/plain",
				},
			],
		});
		const mixed = /Content-Type: multipart\/mixed;\r\n boundary="([^"]+)"/.exec(raw)![1]!;
		const parts = raw.split(`--${mixed}`);
		// The preamble, the alternative body, two attachments and the closing `--`.
		expect(parts).toHaveLength(5);
		expect(parts[1]).toContain("multipart/alternative");
		expect(parts[1]!.indexOf("text/plain")).toBeLessThan(parts[1]!.indexOf("text/html"));
		expect(parts[2]).toContain('Content-Disposition: attachment;\r\n filename="invoice.pdf"');
		expect(decode(parts[2]!.split("\r\n\r\n")[1]!)).toBe("%PDF");
		expect(parts[3]).toContain("filename*=UTF-8''na%C3%AFve%20%22notes%22.txt");
		expect(parts[4]!.startsWith("--")).toBe(true);
	});
});

describe("threading", () => {
	it("writes In-Reply-To and References for a reply", () => {
		const raw = buildMime({
			from: "a@example.com",
			to: ["b@example.com"],
			subject: "Re: Hi",
			html: "",
			inReplyTo: "<2@example.com>",
			references: ["<1@example.com>", "<2@example.com>"],
		});
		const head = raw.split("\r\n\r\n")[0]!.split("\r\n");
		expect(head).toContain("In-Reply-To: <2@example.com>");
		expect(head).toContain("References: <1@example.com> <2@example.com>");
	});
});

describe("encodeAddress", () => {
	it("quotes or encodes a display name as it needs", () => {
		expect(encodeAddress("ada@example.com")).toBe("ada@example.com");
		expect(encodeAddress("Ada <ada@example.com>")).toBe("Ada <ada@example.com>");
		expect(encodeAddress("Lovelace, Ada <ada@example.com>")).toBe(
			'"Lovelace, Ada" <ada@example.com>',
		);
		expect(encodeAddress('"Ada \\"A\\"" <ada@example.com>')).toContain("<ada@example.com>");
		expect(encodeAddress("Zoë <zoe@example.com>")).toBe("=?UTF-8?B?Wm/Dqw==?= <zoe@example.com>");
	});
});
