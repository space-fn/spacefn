# Resources are declared in config/ and read from .env

`infra/` and `Stack` are **Cloudflare**-only now. A **Bun** App declares its **Resources** with the same values as before (`Database.make`, `Queue.make`, `Bucket.make`, `Env.string`) in a top-level `config/` folder. Each **Resource** reads its connection from the `.env` keys Laravel Cloud injects, verbatim: `APP_KEY`, `APP_URL`, `DATABASE_URL`, `REDIS_URL`, `AWS_BUCKET`, `AWS_ENDPOINT_URL`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_URL` and `PORT`. Every declared key is checked once at boot, and a missing one stops the process with its name. A project on **Bun** is one implicit **App** with no `App.make` and no `uses` check. On **Cloudflare**, `infra/` imports the same declarations, so app code moves between **Platforms** unchanged.

## Considered options

- Laravel's `config/*.php` style of plain objects reading `env()`: rejected; declarations stay typed values, as names are declared once.
- Keeping `App.make({ uses })` on Bun: rejected; with one App per project, the least-privilege check only adds ceremony.
