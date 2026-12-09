---
title: CI/CD
icon: cloud-upload
---

# CI/CD

Deploying from CI means every deploy runs the tests first and comes from the commit in git, not from whatever is on someone's machine. It is the same command as from your machine, without the questions:

```bash
npm ci                                  # also runs space gen
npm test
npx space deploy --stage prod --yes
```

`--yes` approves Alchemy's plan without asking. The app's variables come from the CI's environment, so no `.env.<stage>` file is needed: set each variable of `infra/env.ts` as a CI variable, its secrets as CI secrets. A deploy fails, before it changes anything, when one an App needs is missing. To encrypt the secrets in the deploy state, also set `ALCHEMY_STATE_PASSPHRASE` as a CI secret, the same value wherever that stage is deployed from; see [Infrastructure](4-infrastructure.md#state).

## Cloudflare credentials

On your machine, the first deploy signs you in through the browser. CI can't, so it needs an API token. Cloudflare has no OIDC for deploys, so make the token with a second Alchemy Stack rather than in the dashboard: its permissions are in git, a deploy of the Stack changes them, and destroying it revokes the token.

```ts [infra/ci.ts]
// The token CI deploys with. Run with your own login: `npx alchemy deploy infra/ci.ts --stage prod`.
// Again to change its permissions; `npx alchemy destroy infra/ci.ts --stage prod` revokes it.
import * as CF from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

export default Alchemy.Stack(
  "my-app-ci",
  { providers: CF.providers(), state: CF.state() },
  Effect.gen(function* () {
    const { accountId } = yield* yield* CF.CloudflareEnvironment;
    const account = `com.cloudflare.api.account.${accountId}`;
    const token = yield* CF.ApiToken.AccountApiToken("deploy", {
      name: "my-app deploy (CI)",
      policies: [
        {
          effect: "allow",
          permissionGroups: [
            "Workers Scripts Write",
            "Workers KV Storage Write",
            "Workers R2 Storage Write",
            "Account Settings Read",
            "Secrets Store Write",
            "D1 Write",
          ],
          resources: { [account]: "*" },
        },
        {
          effect: "allow",
          permissionGroups: ["Zone Read", "DNS Write", "Workers Routes Write", "SSL and Certificates Write"],
          resources: { [account]: { "com.cloudflare.api.account.zone.*": "*" } },
        },
      ],
    });
    // Where CI reads the token from: see below.
    return { accountId, tokenId: token.tokenId };
  }),
);
```

Keep the groups the app needs:

| Permission groups                                                                      | For                                                                           |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Workers Scripts, Workers KV Storage, Workers R2 Storage: Write; Account Settings: Read | every app                                                                     |
| Secrets Store Write                                                                    | every app: the key to Alchemy's deploy state, read through a temporary Worker |
| D1 Write                                                                               | D1 databases, as the scaffolded app has                                       |
| Queues Write                                                                           | `Queue.make` queues                                                           |
| Hyperdrive Write                                                                       | Postgres databases                                                            |
| Pipelines Write, Workers R2 Data Catalog Write, Account API Tokens Write               | [Observe](../6-guides/10-observe.md)'s Basin store                            |
| Zone Read, DNS Write, Workers Routes Write, SSL and Certificates Write                 | a `domain` in `Cloudflare.make`                                               |
| Zone WAF Write                                                                         | `waf` in `Cloudflare.make`                                                    |

Deploy the Stack from your machine, signed in as yourself. Alchemy keeps its state, and the app's, in the account, so CI and your machine see the same deploys and either can deploy next.

### Into GitHub

Alchemy's GitHub provider stores the token in the repository, so it never leaves the Stack. Add `@alchemy.run/github`, sign in with `gh auth login` or set `GITHUB_TOKEN`, and in the Stack:

```ts [infra/ci.ts]
import * as GitHub from "@alchemy.run/github";
import { Layer } from "effect";

const repo = { owner: "my-org", repository: "my-app" };

// providers: Layer.mergeAll(CF.providers(), GitHub.providers()),
const env = yield* GitHub.Environment("environment", { ...repo, name: "prod" });
yield* GitHub.Secret("api-token", { ...repo, environment: env, name: "CLOUDFLARE_API_TOKEN", value: token.value });
yield* GitHub.Variable("account-id", { ...repo, environment: env, name: "CLOUDFLARE_ACCOUNT_ID", value: accountId });
```

A job reads them with `environment: prod`, as `${{ secrets.CLOUDFLARE_API_TOKEN }}` and `${{ vars.CLOUDFLARE_ACCOUNT_ID }}`; see [GitHub](#github). An environment can also require a reviewer or limit the branches that deploy. For the [preview workflow](#a-stage-per-pull-request), add a `preview` environment with the same secret and variable.

### Into another CI

For Workers Builds, GitLab or any CI Alchemy has no provider for, have the Stack show the token once and paste it into the CI's secrets:

```ts [infra/ci.ts]
import * as Output from "alchemy/Output";
import { Redacted } from "effect";

return { accountId, token: Output.map(token.value, Redacted.value) };
```

Deploy the Stack, copy `token` into the CI as the secret `CLOUDFLARE_API_TOKEN`, and `accountId` as `CLOUDFLARE_ACCOUNT_ID`. Then return `tokenId` instead of `token` and deploy the Stack again, so the value isn't printed on later deploys. Changing the permissions keeps the token, so the CI needs no new value; only a destroyed and recreated Stack does.

## Cloudflare dashboard

[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) deploys on every push to a branch, from a repository you link in the dashboard. The app needs no Wrangler file: you replace the default `npx wrangler deploy` with `space deploy`.

1. Deploy once from your machine, with the production values in `.env.prod`, so the Worker exists:

   ```bash
   npx space deploy --stage prod
   ```

2. In **Workers & Pages**, open that Worker, named like `<app>-worker-prod-<id>`, then **Settings → Builds → Connect**, and pick the repository. Don't use **Create application**: Alchemy names the Worker itself, so you'd get a second, unused one.

3. Set the build:

   | Setting            | Value                                                                                                                                         |
   | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
   | **Git branch**     | `main`                                                                                                                                        |
   | **Build command**  | `npm test`, or empty: the deploy builds the app                                                                                               |
   | **Deploy command** | `npx space deploy --stage prod --yes`                                                                                                         |
   | **Preview builds** | off: their default, `wrangler preview`, needs a Wrangler file                                                                                 |
   | **Root directory** | the app's folder, if it isn't the repository's root                                                                                           |
   | **API token**      | the Stack's token, `my-app deploy (CI)`, from [Cloudflare credentials](#cloudflare-credentials), not a generated one, which lacks permissions |

4. Under **Build variables and secrets**, add:

   - `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN` as a secret, with the Stack's token, as in [Into another CI](#into-another-ci);
   - what `.env.prod` has, as it isn't committed: the variables of `infra/env.ts`, and any `DB_<NAME>_*` and `OTEL_*` variables, with secrets as secrets.

5. Push to `main`. The build installs the dependencies, which runs `space gen`, then runs the two commands.

> [!WARNING]
> Change the app's variables in **Build variables and secrets**, then deploy again. A deploy doesn't read the Worker's own **Variables and Secrets**, and replaces the plain variables set there.

For another stage, such as `staging`, do the same with that stage's Worker, its branch and `--stage staging`. For a stage per pull request, use [GitHub Actions](#a-stage-per-pull-request): Workers Builds has no step to destroy a stage when the pull request closes.

Workers Builds has its own default versions of Bun and the package managers. If installing fails there but works on your machine, pin yours with `packageManager` in `package.json` and a `.node-version` file.

## GitHub

Deploy `main` to `prod` after the tests pass:

```yaml [.github/workflows/deploy.yml]
name: Deploy

on:
  push:
    branches: [main]

concurrency: deploy-prod

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: prod
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm test
      - run: npx space deploy --stage prod --yes
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}
          # infra/env.ts's variables:
          APP_URL: ${{ vars.APP_URL }}
          RESEND_API_KEY: ${{ secrets.RESEND_API_KEY }}
```

`concurrency` keeps two deploys of the same stage from running at once.

### A stage per pull request

Each pull request gets its own copy of the app, and loses it when it closes:

```yaml [.github/workflows/preview.yml]
name: Preview

on:
  pull_request:
    types: [opened, synchronize, reopened, closed]

concurrency: preview-${{ github.event.number }}

jobs:
  preview:
    runs-on: ubuntu-latest
    environment: preview
    env:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}
      APP_URL: https://pr-${{ github.event.number }}.example.com
      RESEND_API_KEY: ${{ secrets.RESEND_API_KEY }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - if: github.event.action != 'closed'
        run: npx space deploy --stage pr-${{ github.event.number }} --yes
      - if: github.event.action == 'closed'
        run: npx space destroy --stage pr-${{ github.event.number }} --yes
```

## GitLab

```yaml [.gitlab-ci.yml]
default:
  image: node:22
  cache:
    paths: [.npm/]
  before_script:
    - npm ci --cache .npm --prefer-offline

stages: [test, deploy]

test:
  stage: test
  script:
    - npm test

deploy:
  stage: deploy
  resource_group: prod
  script:
    - npx space deploy --stage prod --yes
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

Set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from [Into another CI](#into-another-ci), and the app's variables, in **Settings → CI/CD → Variables**, masked and protected for the secrets. `resource_group` keeps two deploys of the stage from running at once.

## A Bun app from CI

A Bun deploy builds a Docker image and runs it in the Docker it runs beside, so run the job on the server, such as on a self-hosted runner there (see [Bun](2-bun.md#on-a-server)). Keep the deploy state off the runner's workspace with a shared store, passed to `Stack.make` as `state` (see [Infrastructure](4-infrastructure.md#state)).

Then the same `npx space deploy --stage prod --yes` runs from the job.
