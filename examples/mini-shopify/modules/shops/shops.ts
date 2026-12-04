import { Effect, LayerMap, Option, Schema } from "effect";
import { Conflict, Input, NotFound, type HttpApp } from "spacefn";

import PlatformDb from "#space/db/platform.ts";
import ShopDb from "#space/db/shop.ts";

import { Slug, type Shop } from "./api.ts";
import { DatabaseHost } from "./host.ts";

/** The path parameters of `/s/:shop/`. */
export const Params = Schema.Struct({ shop: Slug });

/** Every shop, without where its database is. */
export const list = Effect.map(PlatformDb.listShops(), (shops) =>
	shops.map(({ slug, name }): Shop => ({ slug, name })),
);

/** Creates the shop's own database, then records where it is. */
export const create = ({ slug, name }: { readonly slug: string; readonly name: string }) =>
	Effect.gen(function* () {
		if (Option.isSome(yield* PlatformDb.findShop({ slug })))
			return yield* new Conflict({ message: `There's a shop at ${slug} already` });
		const url = yield* (yield* DatabaseHost).create(`shop-${slug}`);
		yield* PlatformDb.addShop({ slug, name, url });
	});

const findRow = (slug: string) =>
	Effect.flatMap(PlatformDb.findShop({ slug }), (shop) =>
		Option.isSome(shop)
			? Effect.succeed(shop.value)
			: Effect.fail(new NotFound({ message: `No shop ${slug}` })),
	);

export const find = (slug: string) =>
	Effect.map(findRow(slug), ({ name }): Shop => ({ slug, name }));

/**
 * Each shop's `ShopDb`, by slug: opened, and migrated, the first time a
 * query or command needs it, and closed after a minute without one. Run on it
 * with {@link onShop}.
 */
export class ShopDatabases extends LayerMap.Service<ShopDatabases>()("mini-shopify/ShopDatabases", {
	lookup: (slug: string) =>
		ShopDb.layer(
			Effect.gen(function* () {
				const shop = yield* findRow(slug);
				return yield* (yield* DatabaseHost).open(shop.url);
			}),
		),
	idleTimeToLive: "1 minute",
}) {}

/** Runs `effect` on the database of the shop at `slug`. */
export const onShop = <A, E, R>(slug: string, effect: Effect.Effect<A, E, R>) =>
	Effect.provide(effect, ShopDatabases.get(slug));

/** Answers 404 for a shop that isn't there, before its page renders. */
export const requireShop = (next: HttpApp) =>
	Effect.andThen(
		Effect.flatMap(Input.params(Params), ({ shop }) => findRow(shop)),
		next,
	);
