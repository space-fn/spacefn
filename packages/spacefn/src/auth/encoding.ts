import { Result } from "effect";
import { Mac } from "effect/crypto";
import { Base64Url } from "effect/encoding";

/** Base64url without padding, the form used for salts, hashes and tokens. */
export const toBase64Url = (bytes: Uint8Array): string => Base64Url.encode(bytes);

/**
 * Decodes base64url, or gives `undefined` for anything else: cookies and tokens
 * are untrusted. Only the spelling `toBase64Url` writes is taken, so one value
 * has one text: Effect's decoder also takes padding and line breaks, and
 * ignores stray bits in the last character.
 */
export const fromBase64Url = (text: string): Uint8Array | undefined => {
	if (!/^[A-Za-z0-9_-]*$/.test(text)) return undefined;
	const bytes = Result.getOrUndefined(Base64Url.decode(text));
	return bytes && toBase64Url(bytes) === text ? bytes : undefined;
};

/** Compares two byte arrays without stopping at the first difference. */
export const constantTimeEqual = (a: Uint8Array, b: Uint8Array): boolean =>
	Mac.timingSafeEqual(a, b);

/** `count` cryptographically random bytes. */
export const randomBytes = (count: number): Uint8Array =>
	crypto.getRandomValues(new Uint8Array(count));
