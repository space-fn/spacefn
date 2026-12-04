import ShopDb from "#space/db/shop.ts";

// Runs on a shop's database: the ShopDb that `onShop` in modules/shops/shops.ts provides.

export const products = ShopDb.listProducts();

/** `price` in cents. */
export const add = ({ name, price, stock }: { name: string; price: number; stock: number }) =>
	ShopDb.addProduct({ name, price: Math.max(0, price), stock: Math.max(0, stock) });

/** One sold: one fewer in stock, if there's one left. */
export const sell = ({ id }: { id: number }) => ShopDb.sellProduct({ id });
