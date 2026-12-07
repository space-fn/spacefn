# Migrations use a schema builder, not SQL

Migrations are TypeScript calls to a Laravel-style schema builder (`schema.create("shops", (t) => ...)`) that renders each database's dialect, instead of the plain SQL files spacefn used while it only supported SQLite. Moving an app between SQLite, Postgres and MySQL then needs no new migrations. It is an abstraction over SQL, not hidden wiring: `space migrate --pretend` prints the exact SQL it will run.

Consequences: codegen no longer parses SQL migrations; it replays the builder into a schema snapshot, which types `.sql` query files and checks each **Model** for drift. A `.sql` query file is the one place an app accepts dialect lock-in.
