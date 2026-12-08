// Builds an RFC 5322 message with MIME parts, for the drivers that send raw
// mail (SMTP, SES). Every line is ASCII and ends in CRLF: headers that aren't
// ASCII are encoded words (RFC 2047), filenames RFC 2231 parameters, and
// bodies base64. Bcc is never written: the envelope carries it.
import { type Attachment, type MailMessage, threadHeaders } from "./message.ts";

const CRLF = "\r\n";
const encoder = new TextEncoder();

/** Base64 of `bytes`, without line breaks. */
export const base64 = (bytes: Uint8Array): string => {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
};

/** Base64 in lines of 76 characters, as MIME bodies want it. */
const base64Lines = (bytes: Uint8Array) => {
	const encoded = base64(bytes);
	const lines: string[] = [];
	for (let i = 0; i < encoded.length; i += 76) lines.push(encoded.slice(i, i + 76));
	return lines.join(CRLF);
};

const isAscii = (value: string) => /^[\x20-\x7e]*$/.test(value);

/**
 * `value` as encoded words of at most 64 characters, folded onto lines of
 * their own, so a header's first line stays under 78. Splits between code
 * points, never inside one.
 */
const encodedWords = (value: string) => {
	const words: string[] = [];
	let chunk = "";
	for (const char of value) {
		if (encoder.encode(chunk + char).length > 39) {
			words.push(chunk);
			chunk = "";
		}
		chunk += char;
	}
	if (chunk !== "") words.push(chunk);
	return words.map((word) => `=?UTF-8?B?${base64(encoder.encode(word))}?=`).join(`${CRLF} `);
};

/** A header value: as it is when it's ASCII, else encoded words. */
const headerText = (value: string) => (isAscii(value) ? value : encodedWords(value));

// `Ada <ada@example.com>` or `ada@example.com`.
const NAMED = /^\s*(.*?)\s*<([^<>]+)>\s*$/;
// The characters a display name can't hold without quotes (RFC 5322 specials).
const SPECIALS = /[()<>[\]:;@\\,."]/;

/** An address for a header, its display name quoted or encoded as it needs. */
export const encodeAddress = (address: string): string => {
	const match = NAMED.exec(address);
	if (!match) return address.trim();
	const [, name = "", email] = match;
	const unquoted = name.startsWith('"') && name.endsWith('"') ? name.slice(1, -1) : name;
	if (unquoted === "") return `<${email}>`;
	if (!isAscii(unquoted)) return `${encodedWords(unquoted)} <${email}>`;
	if (SPECIALS.test(unquoted)) return `"${unquoted.replace(/[\\"]/g, "\\$&")}" <${email}>`;
	return `${unquoted} <${email}>`;
};

/** The bare address of `Ada <ada@example.com>`: `ada@example.com`. */
export const bareAddress = (address: string): string => NAMED.exec(address)?.[2] ?? address.trim();

const filenameParam = (name: string, filename: string) =>
	isAscii(filename)
		? `${name}="${filename.replace(/[\\"]/g, "\\$&")}"`
		: `${name}*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

const boundary = () => `=_spacefn_${crypto.randomUUID().replace(/-/g, "")}`;

/** The day and time as RFC 5322 has it: `Tue, 08 Dec 2026 10:00:00 +0000`. */
const rfc5322Date = (date: Date) => date.toUTCString().replace(/GMT$/, "+0000");

const textPart = (type: "text/plain" | "text/html", body: string) =>
	[
		`Content-Type: ${type}; charset=utf-8`,
		"Content-Transfer-Encoding: base64",
		"",
		base64Lines(encoder.encode(body)),
	].join(CRLF);

const attachmentPart = (attachment: Attachment) =>
	[
		`Content-Type: ${attachment.contentType};${CRLF} ${filenameParam("name", attachment.filename)}`,
		`Content-Disposition: attachment;${CRLF} ${filenameParam("filename", attachment.filename)}`,
		"Content-Transfer-Encoding: base64",
		"",
		base64Lines(attachment.content),
	].join(CRLF);

const multipart = (subtype: "mixed" | "alternative", parts: readonly string[]) => {
	const b = boundary();
	return [
		`Content-Type: multipart/${subtype};${CRLF} boundary="${b}"`,
		"",
		...parts.map((part) => `--${b}${CRLF}${part}`),
		`--${b}--`,
		"",
	].join(CRLF);
};

export interface MimeOptions {
	/** Default: now. */
	readonly date?: Date;
	/** Default: a random one on the sender's domain. */
	readonly messageId?: string;
}

/**
 * The whole message, headers and body, for a raw send. `from` must be set:
 * the driver fills it in before it builds.
 */
export const buildMime = (
	message: MailMessage & { readonly from: string },
	options?: MimeOptions,
): string => {
	const domain = bareAddress(message.from).split("@")[1] ?? "localhost";
	const headers = [
		`From: ${encodeAddress(message.from)}`,
		`To: ${message.to.map(encodeAddress).join(`,${CRLF} `)}`,
		...(message.cc?.length ? [`Cc: ${message.cc.map(encodeAddress).join(`,${CRLF} `)}`] : []),
		...(message.replyTo?.length
			? [`Reply-To: ${message.replyTo.map(encodeAddress).join(`,${CRLF} `)}`]
			: []),
		...Object.entries(threadHeaders(message)).map(([name, value]) => `${name}: ${value}`),
		`Subject: ${headerText(message.subject)}`,
		`Date: ${rfc5322Date(options?.date ?? new Date())}`,
		`Message-ID: ${options?.messageId ?? `<${crypto.randomUUID()}@${domain}>`}`,
		"MIME-Version: 1.0",
	];
	const body =
		message.text === undefined
			? textPart("text/html", message.html)
			: multipart("alternative", [
					textPart("text/plain", message.text),
					textPart("text/html", message.html),
				]);
	const content = message.attachments?.length
		? multipart("mixed", [body, ...message.attachments.map(attachmentPart)])
		: body;
	return `${headers.join(CRLF)}${CRLF}${content}`;
};
