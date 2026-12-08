# ORM depth: Scopes as functions, typed keys, soft deletes as the only Default scope

The ORM gains many-to-many relations, pagination, Scopes, soft deletes, upsert, aggregates, bulk writes and `chunk`. Each one follows ADR 0001: what a query does is visible where it is written, and every column or table it names is checked by the types.

- **Scopes are plain functions,** `(q) => q.where(...)`, kept as statics on the Model and applied with `Query.pipe(Post.published, Post.byAuthor(id))`. There is no registry of named Scopes.
- **Soft deletes are the only Default scope.** `softDeletes: true` needs a `deletedAt` field and a `deleted_at` column, both checked for Drift, and the name is fixed. Apps can't declare a Default scope of their own. A hidden tenant filter is a classic leak, and raw `.sql` queries skip it anyway, so tenancy stays an explicit `.pipe(forTeam(id))`. A relation loaded with `.with` respects the related Model's soft deletes. Deleting a parent never cascades.
- **Nothing a query names is a plain string.**
  - Upsert keys and aggregates take Column refs: `upsert(input, { on: [Product.sku] })`.
  - Relation keys (`foreignKey`, `localKey`, `ownerKey`) are literals typed against each Model's fields. They can't be Column refs, because two Models that name each other aren't defined yet when the static runs.
  - A Pivot's table and keys are literals checked against the tables `space gen` writes.
- **A Pivot holds only its two keys.** Its name is required, with no `product_tag` naming convention. A link that carries data, such as a team member's role, is its own Model reached through `hasMany` and `belongsTo`.
- **`sync` inserts first, then deletes.** D1 has no transactions, so `sync` runs `INSERT … ON CONFLICT DO NOTHING`, then `DELETE … NOT IN`. A failure halfway leaves extra links, never missing ones. `make:migration --pivot` writes the unique index this relies on.
- **Pagination is offset only.** `paginate({ page, perPage })` gives a Paginated result, `{ rows, total, page, perPage, pages }`, shaped for the Kit's `Table.page` and `Pagination`. Keyset paging exists only inside `chunk(size)`, a `Stream` of row arrays ordered by primary key. A custom `orderBy` with `chunk` is a defect.
- **Bulk `update` and `delete` are one statement each** and give the number of rows they changed. `update` also sets the fields that set themselves, such as `updatedAt`, and `delete` soft-deletes on a soft-deleting Model.

## Considered options

- Named Scopes (`Post.scope("published", …)`, then `.published()`): rejected. They need a registry and extra typing machinery, and a function does the same job.
- App-defined Default scopes: rejected, for the reasons above.
- Extra columns on a Pivot (`withPivot`): rejected, since a Model already models a link that carries data.
- Delete-then-insert for `sync`: rejected. On D1, a failure halfway would leave links missing.
- Cursor pagination in the public API: deferred until an app needs it.
- `whereHas` and `updateOrCreate`: left out. `whereHas` waits for a real need, and `upsert` covers `updateOrCreate`.
