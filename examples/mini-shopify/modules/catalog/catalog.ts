import { ShopDb } from "#config/db.ts";

import { Product } from "./models.ts";

// Runs on a shop's database: the ShopDb that `onShop` in modules/shops/shops.ts provides.

export const products = Product.query().orderBy(Product.columns.name.asc()).get();

/** `price` in cents. */
export const add = ({ name, price, stock }: { name: string; price: number; stock: number }) =>
	Product.create({ name, price: Math.max(0, price), stock: Math.max(0, stock) });

/** One sold: one fewer in stock, if there's one left. A query, so two sales can't both take the last. */
export const sell = ({ id }: { id: number }) => ShopDb.sellProduct({ id });
