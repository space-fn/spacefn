import { Schema } from "effect";

/** A page of rows from `paginate`, with what a pager needs. */
export interface Paginated<A> {
	readonly rows: readonly A[];
	/** The rows on every page. */
	readonly total: number;
	/** This page, from 1. */
	readonly page: number;
	readonly perPage: number;
	/** How many pages there are: 0 when there are no rows. */
	readonly pages: number;
}

export const Paginated = {
	/** The Schema of a page of `row`s, for a Query's `success`: `Paginated.schema(IssueRow)`. */
	schema: <S extends Schema.Top>(row: S) =>
		Schema.Struct({
			rows: Schema.Array(row),
			total: Schema.Number,
			page: Schema.Number,
			perPage: Schema.Number,
			pages: Schema.Number,
		}),
};
