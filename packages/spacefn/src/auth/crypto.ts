import { Context, Effect, Layer } from "effect";
import { Kdf, Mac, SecureRandom } from "effect/crypto";

const layer = Layer.mergeAll(Mac.layerWebCrypto, Kdf.layerWebCrypto).pipe(
	Layer.provide(SecureRandom.layerWebCrypto),
);

let built: Context.Context<Mac.Mac | Kdf.Kdf> | undefined;
/** Effect's WebCrypto `Mac` and `Kdf`, built once. */
const services = Effect.suspend(() =>
	built
		? Effect.succeed(built)
		: Effect.map(Effect.scoped(Layer.build(layer)), (context) => (built = context)),
);

/**
 * The HMAC of `data` under `key`. A failure is a defect: the key and the data
 * are checked before they get here.
 */
export const hmacSign = (algorithm: Mac.Algorithm, key: Uint8Array, data: Uint8Array) =>
	Effect.gen(function* () {
		const mac = Context.get(yield* services, Mac.Mac);
		return yield* mac.sign(yield* Mac.key(algorithm, key), data);
	}).pipe(Effect.orDie);

/** Whether `tag` is the HMAC of `data` under `key`, compared in constant time. */
export const hmacVerify = (
	algorithm: Mac.Algorithm,
	key: Uint8Array,
	tag: Uint8Array,
	data: Uint8Array,
) =>
	Effect.gen(function* () {
		const mac = Context.get(yield* services, Mac.Mac);
		return yield* mac.verify(yield* Mac.key(algorithm, key), tag, data);
	}).pipe(Effect.orDie);

/** PBKDF2-SHA256 of `secret`, `length` bytes long. */
export const pbkdf2Sha256 = (
	secret: Uint8Array,
	salt: Uint8Array,
	iterations: number,
	length: number,
) =>
	Effect.gen(function* () {
		const kdf = Context.get(yield* services, Kdf.Kdf);
		return yield* kdf.derive(Kdf.pbkdf2({ hash: Kdf.pbkdf2Sha256.hash, iterations }), secret, {
			salt,
			length,
		});
	}).pipe(Effect.orDie);
