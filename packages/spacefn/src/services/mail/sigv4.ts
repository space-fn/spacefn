// AWS Signature Version 4, with WebCrypto, for the SES driver: it runs on
// Workers too, where the AWS SDK is too heavy.
// https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html

export interface AwsCredentials {
	readonly accessKeyId: string;
	readonly secretAccessKey: string;
	/** Set for temporary credentials, such as a Lambda role's. */
	readonly sessionToken?: string | undefined;
}

export interface SignInput {
	readonly method: string;
	readonly url: string;
	/** The headers to send and sign. `host` and `x-amz-date` are added. */
	readonly headers: Readonly<Record<string, string>>;
	readonly body: string;
	readonly region: string;
	readonly service: string;
	readonly credentials: AwsCredentials;
	readonly now: Date;
}

const encoder = new TextEncoder();

const hex = (bytes: ArrayBuffer) =>
	Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

const sha256 = async (value: string) =>
	hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

const hmac = async (key: ArrayBuffer | Uint8Array<ArrayBuffer>, value: string) =>
	crypto.subtle.sign(
		"HMAC",
		await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
		encoder.encode(value),
	);

/** RFC 3986 encoding, as SigV4 wants it: `encodeURIComponent` leaves `!'()*` as they are. */
const uriEncode = (value: string) =>
	encodeURIComponent(value).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);

const canonicalQuery = (search: URLSearchParams) =>
	[...search]
		.map(([key, value]) => [uriEncode(key), uriEncode(value)] as const)
		.sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
		.map(([key, value]) => `${key}=${value}`)
		.join("&");

/** The headers to send: those given, `host`, `x-amz-date`, the session token, and `authorization`. */
export const signRequest = async (input: SignInput): Promise<Record<string, string>> => {
	const url = new URL(input.url);
	const amzDate = input.now
		.toISOString()
		.replace(/[-:]/g, "")
		.replace(/\.\d{3}/, "");
	const date = amzDate.slice(0, 8);
	const headers: Record<string, string> = {
		...Object.fromEntries(
			Object.entries(input.headers).map(([name, value]) => [name.toLowerCase(), value]),
		),
		host: url.host,
		"x-amz-date": amzDate,
		...(input.credentials.sessionToken
			? { "x-amz-security-token": input.credentials.sessionToken }
			: {}),
	};
	const names = Object.keys(headers).sort();
	const signedHeaders = names.join(";");
	const canonicalRequest = [
		input.method,
		url.pathname
			.split("/")
			.map((segment) => uriEncode(decodeURIComponent(segment)))
			.join("/") || "/",
		canonicalQuery(url.searchParams),
		names.map((name) => `${name}:${headers[name]!.trim().replace(/\s+/g, " ")}\n`).join(""),
		signedHeaders,
		await sha256(input.body),
	].join("\n");
	const scope = `${date}/${input.region}/${input.service}/aws4_request`;
	const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256(canonicalRequest)].join(
		"\n",
	);
	let key: ArrayBuffer | Uint8Array<ArrayBuffer> = encoder.encode(
		`AWS4${input.credentials.secretAccessKey}`,
	);
	for (const part of [date, input.region, input.service, "aws4_request"])
		key = await hmac(key, part);
	const signature = hex(await hmac(key, stringToSign));
	return {
		...headers,
		authorization: `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
	};
};
