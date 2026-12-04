// `space db seed --db shop`, with DB_SHOP_URL set to the shop's database: a few products to try it with.
import { Effect } from "effect";

import { ProductFactory } from "#modules/catalog/models.ts";

export default Effect.gen(function* () {
	yield* ProductFactory.createMany(3);
	yield* ProductFactory.state("soldOut").create({ name: "Last season's mug" });
});
