# Env names are Laravel Cloud's

Every variable spacefn reads has the name Laravel Cloud injects or Laravel's own `.env` uses, so an App deploys to Cloud with nothing to rename. Attached resources are Cloud's verbatim: `DATABASE_URL`, `REDIS_URL`, `REDIS_PREFIX`, `AWS_BUCKET`, `AWS_ENDPOINT_URL`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_URL` and `PORT`. Keys the user sets take Laravel's names: `APP_KEY`, `APP_URL`, `MAIL_*`, `RESEND_KEY`. A `SPACE_*` name is only for a value spacefn sets itself (`SPACE_ROLE`, `SPACE_DATA_DIR`), never for something a host provides. This extends [0006](0006-resources-are-declared-in-config-and-read-from-env.md).

## Considered options

- spacefn's own names (`SPACE_REDIS_URL`, `MAILER_*`): rejected; every deploy would need a mapping from what Cloud injects, and Laravel users would meet a second vocabulary for the same things.
