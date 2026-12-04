// The shops' queries and commands, as the pages see them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
import { Schema } from "effect";
import { Command, Query } from "effect/ui";

/** A shop's address, `/s/<slug>`, and its database's name. */
export const Slug = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,30}$/)));

export const Shop = Schema.Struct({ slug: Schema.String, name: Schema.String });
export type Shop = typeof Shop.Type;

/** Why the server refused: a taken address, or a shop that isn't there. */
export const Refused = Schema.TaggedStruct("Refused", { message: Schema.String });

export class ListShops extends Query.Service<ListShops>()("shops/ListShops", {
	success: Schema.Array(Shop),
	staleTime: "1 minute",
}) {}

export class FindShop extends Query.Service<FindShop>()("shops/FindShop", {
	args: { slug: Schema.String },
	success: Shop,
	error: Refused,
	staleTime: "1 minute",
}) {}

/** Opens a shop: its own database, and its entry in the platform's. */
export class CreateShop extends Command.Service<CreateShop>()("shops/CreateShop", {
	args: { slug: Slug, name: Schema.NonEmptyString },
	error: Refused,
	invalidates: () => [ListShops],
}) {}
