// What the pages' Queries and Commands run on the server. The browser calls them over RPC.
import { Api } from "spacefn";

import * as Shops from "./shops.ts";

export default Api.handle({
	ListShops: () => Shops.list,
	FindShop: ({ shop }) => Shops.find(shop),
	CreateShop: Shops.create,
});
