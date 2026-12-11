// The shops' Queries and Commands, as the pages see them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
import { Schema } from "effect";
import { Conflict, NotFound } from "spacefn/errors";
import { Command, Query } from "spacefn/ui";

/** A shop's address, `/s/<slug>`, and its database's name. */
export const Slug = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,30}$/)));

export const Shop = Schema.Struct({ slug: Schema.String, name: Schema.String });
export type Shop = typeof Shop.Type;

export const ListShops = Query.make("ListShops", {
	success: Schema.Array(Shop),
	access: "anyone",
	staleTime: "1 minute",
});

/** The shop at `/s/:shop`: the storefront's param, so a shop that isn't there is a 404. */
export const FindShop = Query.make("FindShop", {
	payload: { shop: Slug },
	success: Shop,
	errors: [NotFound],
	access: "anyone",
	staleTime: "1 minute",
});

/** Opens a shop: its own database, and its entry in the platform's. A taken address is a Conflict. */
export const CreateShop = Command.make("CreateShop", {
	payload: { slug: Slug, name: Schema.NonEmptyString },
	errors: [Conflict],
	access: "anyone",
	invalidates: () => [ListShops],
});
