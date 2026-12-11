import { Context } from "effect";

/**
 * What every key spacefn writes to Redis starts with: `REDIS_PREFIX`, as
 * Laravel Cloud sets it, else `space:`. It lets the keys share a database
 * with the App's own, or with another App's.
 */
export const RedisPrefix = Context.Reference<string>("spacefn/bun/RedisPrefix", {
	defaultValue: () => "space:",
});
