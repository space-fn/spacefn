import { Effect, Schema } from "effect";

import { constantTimeEqual, fromBase64Url, randomBytes, toBase64Url } from "./encoding.ts";

/**
 * The most PBKDF2 iterations Workers accept, and the default everywhere, so a
 * hash made on one Platform verifies on the others. It is below OWASP's
 * 600,000, so pair passwords with rate limiting on sign-in and a `pepper`.
 */
export const MAX_ITERATIONS = 100_000;
/**
 * OWASP's count for PBKDF2-SHA256. Pass it as `iterations` on Node and AWS;
 * a Worker can neither make nor verify such a hash, so an App that may move
 * to Cloudflare keeps the default.
 */
export const RECOMMENDED_ITERATIONS = 600_000;
/** Past this a count is a mistake or a corrupted row, not a cost. */
const ITERATIONS_LIMIT = 10_000_000;
export const MIN_PASSWORD_LENGTH = 12;
/** Limits the work one request can ask for. */
export const MAX_PASSWORD_LENGTH = 1024;

const ALGORITHM = "pbkdf2-sha256";
const SALT_BYTES = 16;
const KEY_BYTES = 32;

/** A password the policy refuses. Show `message` to the user. */
export class WeakPassword extends Schema.TaggedError<WeakPassword>()("WeakPassword", {
	reason: Schema.Literals(["too-short", "too-long"]),
	message: Schema.String,
}) {}

export interface PasswordOptions {
	/**
	 * Iterations for new hashes, and the target `needsRehash` compares with.
	 * Default `MAX_ITERATIONS`, which is also the most a Worker takes; on Node
	 * and AWS use `RECOMMENDED_ITERATIONS`.
	 */
	readonly iterations?: number;
	/**
	 * A server secret mixed in before PBKDF2. Keep it outside the database (an
	 * env secret), so a stolen database alone can't be brute-forced. Hashing and
	 * verifying must use the same value.
	 */
	readonly pepper?: string;
}

export interface PasswordCheck {
	readonly valid: boolean;
	/** The hash used fewer iterations than the target: store a fresh hash after this sign-in. */
	readonly needsRehash: boolean;
}

/**
 * One spelling per password: a phone and a laptop can type the same "é" as one
 * code point or as two, and NFKC makes them the same bytes.
 */
const normalize = (password: string) => password.normalize("NFKC");

/** In characters as the user counts them, not UTF-16 units: an emoji is one. */
const lengthOf = (password: string) => {
	let count = 0;
	for (const _ of password) count++;
	return count;
};

/** The parts of a hash `Password.hash` made, or `undefined` for anything else. */
const parse = (stored: string) => {
	const [algorithm, count, salt, key, extra] = stored.split("$");
	const saltBytes = fromBase64Url(salt ?? "");
	const expected = fromBase64Url(key ?? "");
	if (algorithm !== ALGORITHM || extra !== undefined || !saltBytes || !expected) return undefined;
	return { iterations: Number(count), salt: saltBytes, expected };
};

/** Workers refuse more than `MAX_ITERATIONS`, with an error that doesn't say why. */
const onWorkers = () =>
	(globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ===
	"Cloudflare-Workers";

const checkIterations = (iterations: number) => {
	const most = onWorkers() ? MAX_ITERATIONS : ITERATIONS_LIMIT;
	if (!Number.isInteger(iterations) || iterations < 1 || iterations > most)
		throw new RangeError(
			`Iterations must be an integer from 1 to ${most}${onWorkers() ? ", the most a Worker takes" : ""}`,
		);
};

const derive = (password: string, salt: Uint8Array, iterations: number, pepper?: string) =>
	Effect.promise(async () => {
		let input: BufferSource = new TextEncoder().encode(password);
		if (pepper !== undefined) {
			const key = await crypto.subtle.importKey(
				"raw",
				new TextEncoder().encode(pepper),
				{ name: "HMAC", hash: "SHA-256" },
				false,
				["sign"],
			);
			input = await crypto.subtle.sign("HMAC", key, input);
		}
		const key = await crypto.subtle.importKey("raw", input, "PBKDF2", false, ["deriveBits"]);
		const bits = await crypto.subtle.deriveBits(
			{ name: "PBKDF2", salt: new Uint8Array(salt), iterations, hash: "SHA-256" },
			key,
			KEY_BYTES * 8,
		);
		return new Uint8Array(bits);
	});

/**
 * Hashes a password as `pbkdf2-sha256$<iterations>$<salt>$<hash>`. The format
 * records its parameters, so the count can change later without breaking old
 * hashes. Fails with `WeakPassword` outside the length policy. The password is
 * NFKC-normalized first, and its length counted in characters.
 */
const hash = (
	password: string,
	options: PasswordOptions = {},
): Effect.Effect<string, WeakPassword> =>
	Effect.gen(function* () {
		password = normalize(password);
		if (lengthOf(password) < MIN_PASSWORD_LENGTH)
			return yield* new WeakPassword({
				reason: "too-short",
				message: `Use at least ${MIN_PASSWORD_LENGTH} characters`,
			});
		if (password.length > MAX_PASSWORD_LENGTH)
			return yield* new WeakPassword({
				reason: "too-long",
				message: `Use at most ${MAX_PASSWORD_LENGTH} characters`,
			});
		const iterations = options.iterations ?? MAX_ITERATIONS;
		checkIterations(iterations);
		const salt = randomBytes(SALT_BYTES);
		const key = yield* derive(password, salt, iterations, options.pepper);
		return [ALGORITHM, iterations, toBase64Url(salt), toBase64Url(key)].join("$");
	});

/**
 * Checks a password against a stored hash in constant time. The length policy
 * isn't applied, so passwords set before a policy change keep working; an
 * oversized one is simply invalid. A malformed stored hash is a defect, so a
 * corrupted row can't pass as a wrong password: ask `Password.isHash` first
 * where a row may hold another library's hash. A hash made before passwords
 * were normalized still verifies as typed, and is due for a rehash.
 */
const verify = (
	password: string,
	stored: string,
	options: PasswordOptions = {},
): Effect.Effect<PasswordCheck> =>
	Effect.gen(function* () {
		const parsed = parse(stored);
		if (!parsed) return yield* Effect.die(new Error("Stored password hash is malformed"));
		const { iterations, salt, expected } = parsed;
		checkIterations(iterations);
		const target = options.iterations ?? MAX_ITERATIONS;
		if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH)
			return { valid: false, needsRehash: false };
		const normal = normalize(password);
		const actual = yield* derive(normal, salt, iterations, options.pepper);
		if (constantTimeEqual(actual, expected))
			return { valid: true, needsRehash: iterations < target };
		if (normal === password) return { valid: false, needsRehash: iterations < target };
		const typed = yield* derive(password, salt, iterations, options.pepper);
		return { valid: constantTimeEqual(typed, expected), needsRehash: true };
	});

/**
 * Whether `stored` is a hash `Password.hash` made. For an App that imported
 * users with another library's hashes: verify those with that library, then
 * store `Password.hash` of the password that passed.
 */
const isHash = (stored: string): boolean => parse(stored) !== undefined;

/**
 * Password hashing that runs on Workers, Node and Lambda alike (WebCrypto
 * PBKDF2). A hash of more than `MAX_ITERATIONS` is for Node and AWS only.
 */
export const Password = { hash, verify, isHash } as const;
