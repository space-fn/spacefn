// What the storefront's queries and commands run on the server, each on its shop's database.
import { Effect, Layer } from "effect";

import { onShop, type ShopDatabases } from "#modules/shops/shops.ts";
import type ShopDb from "#space/db/shop.ts";

import { AddProduct, ListProducts, SellProduct } from "./api.ts";
import * as Catalog from "./catalog.ts";

/**
 * A body that runs on its shop's database, with the app's services, captured when the
 * server builds this Layer. A failure the page can't handle is a defect.
 */
const serve = <Args, A, E, R>(body: (args: Args) => Effect.Effect<A, E, R>) =>
	Effect.map(
		Effect.context<Exclude<R, ShopDb> | ShopDatabases>(),
		(services) => (args: Args & { readonly shop: string }) =>
			onShop(args.shop, body(args)).pipe(Effect.orDie, Effect.provideContext(services)),
	);

export default Layer.mergeAll(
	ListProducts.toLayer(serve(() => Catalog.products)),
	AddProduct.toLayer(serve(Catalog.add)),
	SellProduct.toLayer(serve(Catalog.sell)),
);
