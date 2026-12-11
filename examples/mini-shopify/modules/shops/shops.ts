import { Effect, LayerMap, Option } from "effect";
import { Conflict } from "spacefn/errors";

import { ShopDb } from "#config/db.ts";

import type * as Api from "./api.ts";
import { ShopCreated } from "./events.ts";
import { DatabaseHost } from "./host.ts";
import { Shop } from "./models.ts";

/** What the pages see of a shop: not where its database is. */
const view = ({ slug, name }: Shop): Api.Shop => ({ slug, name });

/** Every shop, by name. */
export const list = Effect.map(Shop.query().orderBy(Shop.columns.name.asc()).get(), (shops) =>
	shops.map(view),
);

/** Creates the shop's own database, records where it is, and tells ShopCreated's listeners. */
export const create = ({ slug, name }: { readonly slug: string; readonly name: string }) =>
	Effect.gen(function* () {
		if (Option.isSome(yield* Shop.find(slug)))
			return yield* new Conflict({ message: `There's a shop at ${slug} already` });
		const url = yield* (yield* DatabaseHost).create(`shop-${slug}`);
		const shop = yield* Shop.create({ slug, name, url });
		yield* ShopCreated.dispatch({ shop });
	});

/** The shop at `slug`, or `NotFound`. */
export const find = (slug: string) => Effect.map(Shop.findOrFail(slug), view);

/**
 * Each shop's `ShopDb`, by slug: opened, and migrated, the first time a
 * query or command needs it, and closed after a minute without one. Run on it
 * with {@link onShop}.
 */
export class ShopDatabases extends LayerMap.Service<ShopDatabases>()("mini-shopify/ShopDatabases", {
	lookup: (slug: string) =>
		ShopDb.layer(
			Effect.gen(function* () {
				const shop = yield* Shop.findOrFail(slug);
				return yield* (yield* DatabaseHost).open(shop.url);
			}),
		),
	idleTimeToLive: "1 minute",
}) {}

/** Runs `effect` on the database of the shop at `slug`. */
export const onShop = <A, E, R>(slug: string, effect: Effect.Effect<A, E, R>) =>
	Effect.provide(effect, ShopDatabases.get(slug));
