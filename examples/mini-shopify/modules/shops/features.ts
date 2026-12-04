import { Feature } from "spacefn";

import { User } from "#modules/users/models.ts";

/**
 * GET /api/shops, for users who verified their email; decided once per user.
 * `space feature:activate public-api --for <user id>` lets one in early.
 */
export const PublicApi = Feature.make("public-api", {
	for: User,
	resolve: (user) => user.email_verified_at !== null,
});
