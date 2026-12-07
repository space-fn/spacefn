// What the storefront's Queries and Commands run on the server, each on its shop's database.
import { Api } from "spacefn";

import { onShop } from "#modules/shops/shops.ts";

import * as Catalog from "./catalog.ts";

export default Api.handle({
	ListProducts: ({ shop }) => onShop(shop, Catalog.products),
	AddProduct: ({ shop, ...product }) => onShop(shop, Catalog.add(product)),
	SellProduct: ({ shop, id }) => onShop(shop, Catalog.sell({ id })),
});
