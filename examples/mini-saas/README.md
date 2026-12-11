# mini-saas

A team issue tracker: workspaces with members and invites, projects and issues, a free and a pro plan, API tokens and two-factor sign-in. One app on Bun, with the staff back office under `/admin` (behind `ADMIN_TOKEN`), and Observe beside it.

```sh
cp .env.example .env    # then fill in APP_KEY, ADMIN_TOKEN and OBSERVE_TOKEN
pnpm exec space migrate --seed    # Ada (owner) and Grace (member) in "acme"; password "correct horse battery"
pnpm exec space dev     # http://localhost:5173, staff at /admin; Observe beside it, behind OBSERVE_TOKEN
pnpm test
```

How it fits together:

- **Config.** `config/` declares the app's Resources: the `Main` database (`config/db.ts`, libSQL), the queues, the `Attachments` Bucket, the env variables and Observe. `.env.example` lists the variables they read.
- **Modules.** `modules/users/` (sign-up, sign-in, email verification, password reset, sessions and API tokens), `modules/account/` (two-factor with TOTP and recovery codes, tokens), `modules/workspaces/` (workspaces, members, invites, plans and the `Board` Feature) and `modules/issues/` (projects, issues, comments, attachments, the API). `app/` only wires them.
- **Auth.** `app/entry.ts` gives `Auth.session({ user: User, tokens: true })`: a cookie for the browser, `Authorization: Bearer` for `/api/v1/w/:workspace/issues`. The two-factor secret is `Crypt.encrypted` with `APP_KEY`. The App refuses cross-site posts on its own, with no `csrf` middleware.
- **Jobs and the schedule.** Mail (invites, verification, resets, receipts, digests) goes through Jobs on the `Emails` queue with retries and backoff; the issue webhook through `Work`. Events (`PlanChanged`, `IssueAssigned`, `CommentAdded`) reach their Jobs with `listen`. The schedule deletes expired sessions and sends a daily digest.
- **Files.** An issue's attachments go to the `Attachments` Bucket from a multipart form (`app/routes/w/[workspace]/issues/[ref]/files.ts`) and come back through `files/[id].ts`. `app/public/` is served by `staticFiles()`.
- **Pages** are Effect UI components in Kit's shell (`lib/ui/frame.ts`): the board (a pro Feature), the issue page with live comments and a count of who has it open (a Presence Channel), settings, invites and the account page. English and French in `app/lang/`; `/lang/:locale` sets the `lang` cookie.
- **Kv** remembers the last workspace each user opened, so it's listed first.
- **Admin**: `app/routes/admin/` are plain HTML Endpoints behind `lib/admin/gate.ts`, which keeps `ADMIN_TOKEN` in a cookie scoped to `/admin`.
- **Console**: `space plan:set --workspace acme --plan pro` and `space token:create --email ada@example.com`. `database/main/seed.ts` is the seed.
- **Tests** (`modules/*/*.test.ts`) run the app with `testApp` on a fresh database and call the pages' Queries and Commands as the browser does.

`FEATURES.md` lists which spacefn feature is used where, and whether it worked; `FINDINGS.md` the bugs fixed and the rough edges found on the way.
