# mini-saas

A team issue tracker: workspaces with members and invites, projects and issues, a free and a pro plan, API tokens and two-factor sign-in. A Stack of three Apps on the Node Platform (run by Bun): `web` (the product), `admin` (the staff back office, behind `ADMIN_TOKEN`) and Observe.

```sh
cp .env.example .env    # then fill in AUTH_SECRET, APP_KEY, ADMIN_TOKEN and OBSERVE_TOKEN
pnpm exec space migrate --seed    # Ada (owner) and Grace (member) in "acme"; password "correct horse battery"
pnpm exec space dev --app web     # http://localhost:5173; Observe beside it, behind OBSERVE_TOKEN
pnpm exec space dev --app admin --port 5180
pnpm test
```

How it fits together:

- **Three Apps, one database.** `infra/app.ts` makes the Stack. `web` and `admin` share `Main` (`infra/db.ts`, libSQL); `admin` lists the Resources every module's `api.server.ts` needs, as every App serves every module (see FINDINGS).
- **Modules.** `modules/users/` (sign-up, sign-in, email verification, password reset, sessions and API tokens), `modules/account/` (two-factor with TOTP and recovery codes, tokens), `modules/workspaces/` (workspaces, members, invites, plans and the `Board` Feature) and `modules/issues/` (projects, issues, comments, attachments, the API). `app/` only wires them.
- **Auth.** `app/web/entry.ts` gives `Auth.session({ user: User, tokens: true })`: a cookie for the browser, `Authorization: Bearer` for `/api/v1/w/:workspace/issues`. The two-factor secret is `Crypt.encrypted` with `APP_KEY`. The App refuses cross-site posts on its own, with no `csrf` middleware.
- **Jobs and the schedule.** Mail (invites, verification, resets, receipts, digests) goes through Jobs on the `Emails` queue with retries and backoff; the issue webhook through `Work`. Events (`PlanChanged`, `IssueAssigned`, `CommentAdded`) reach their Jobs with `listen`. The schedule deletes expired sessions and sends a daily digest.
- **Files.** An issue's attachments go to the `Attachments` Bucket from a multipart form (`app/web/routes/w/[workspace]/issues/[ref]/files.ts`) and come back through `files/[id].ts`. Each App's `app/<name>/public/` is served by `staticFiles()`.
- **Pages** are Effect UI components in Kit's shell (`lib/ui/frame.ts`): the board (a pro Feature), the issue page with live comments and a count of who has it open (a Presence Channel), settings, invites and the account page. English and French in `app/web/lang/`; `/lang/:locale` sets the `lang` cookie.
- **Kv** remembers the last workspace each user opened, so it's listed first.
- **Console**: `space plan:set --workspace acme --plan pro` and `space token:create --email ada@example.com`. `database/main/seed.ts` is the seed.
- **Tests** (`modules/*/*.test.ts`) run the Apps with `testApp` on a fresh database and call the pages' Queries and Commands as the browser does.

`FEATURES.md` lists which spacefn feature is used where, and whether it worked; `FINDINGS.md` the bugs fixed and the rough edges found on the way.
