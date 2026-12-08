/**
 * Translated columns: one JSON column that maps each Locale to its value, so
 * reads need no join and a new Locale needs no migration.
 */
import { Schema } from "effect";
import { Model as EffectModel, type VariantSchema } from "effect/schema";

import type { LocaleName } from "../../lang/lang.ts";

/** A Translated column's value: its text in each Locale it has. */
export type Translations<A> = { readonly [L in LocaleName]?: A };

/** Changes to a Translated column: a Locale's new value, or `null` to remove that Locale. */
export type TranslationsPatch<A> = { readonly [L in LocaleName]?: A | null };

/** Marks a Translated field, and holds the schema of each Locale's value. */
export const TRANSLATED = "~spacefn/translated";

type Stored<T> = Schema.Codec<T, string>;

export interface TranslatedField<A> extends VariantSchema.Field<{
	readonly select: Stored<Translations<A>>;
	readonly insert: Stored<Translations<A>>;
	readonly update: Schema.optionalKey<Stored<TranslationsPatch<A>>>;
	readonly json: Schema.Codec<Translations<A>, unknown>;
	readonly jsonCreate: Schema.Codec<Translations<A>, unknown>;
	readonly jsonUpdate: Schema.optionalKey<Schema.Codec<TranslationsPatch<A>, unknown>>;
}> {
	readonly [TRANSLATED]: Schema.Top;
}

const stored = (schema: Schema.Top) => Schema.fromJsonString(Schema.toCodecJson(schema));

/**
 * A field with a value per Locale, in one JSON column: `t.translated("name")`
 * in its migration. The default Locale's value is required. `update` merges
 * per Locale, and `{ fr: null }` removes one. Read it in the request's Locale
 * with `Translation.pick(product.name)`; query one Locale with `Product.columns.name.in("fr")`.
 *
 * ```ts
 * class Product extends Model.Class<Product>("Product")(
 * 	{ id: Model.Id, name: Model.Translated(Schema.String) },
 * 	{ table: "products", db: ShopDb },
 * ) {}
 * yield* Product.create({ name: { en: "Chair", fr: "Chaise" } });
 * ```
 */
export const Translated = <S extends Schema.Top>(schema: S): TranslatedField<S["Type"]> => {
	const map = Schema.Record(Schema.String, schema);
	const patch = Schema.Record(Schema.String, Schema.NullOr(schema));
	const field = EffectModel.Field({
		select: stored(map),
		insert: stored(map),
		update: Schema.optionalKey(stored(patch)),
		json: map,
		jsonCreate: map,
		jsonUpdate: Schema.optionalKey(patch),
	});
	return Object.assign(field, { [TRANSLATED]: schema }) as never;
};

/** The schema of each Locale's value, when `field` is Translated. */
export const translatedValue = (field: unknown): Schema.Top | undefined =>
	typeof field === "object" && field !== null && TRANSLATED in field
		? (field as TranslatedField<unknown>)[TRANSLATED]
		: undefined;

/** A JSON path key for `locale`: Locales are letters, digits and `-`. */
export const localeKey = (locale: string): string => {
	if (!/^[A-Za-z0-9-]+$/.test(locale)) throw new Error(`${locale} is not a Locale`);
	return locale;
};
