# Findings

What building mini-saas showed about spacefn: bugs (fixed in this branch, each
with a test), rough edges in the design, and problems in the docs, each with
what came of it.

## Bugs fixed

| #   | What                                                                                                                                                     | Fix                                                                                                                                |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `space make:auth` wrote the login pages to `app/routes/` and imported `#space/db/<db>.ts`, which a Stack of several Apps doesn't have.                   | `--app <name>`: the pages go to `app/<name>/routes/`, the imports to `#space/<name>/...`. Asks for it when there are several Apps. |
| 2   | `vitest` on a Stack of several Apps failed with `APP_PICK`: the Vite plugin wanted `--app`, which a test run can't pass.                                 | In test mode the plugin picks the first App; `testApp(App)` still loads each App's own entry.                                      |
| 3   | `testApp(...).rpc(LiveQuery)` was typed `Exit<never>` (an `unknown` in practice), though it answers the Query's first result.                            | `ExitOf` reads a live Query's Stream too.                                                                                          |
| 4   | The icon sprite scanned only `app/`, so icons used in `lib/` or `modules/` were blank.                                                                   | The sprite scans the project's source folders.                                                                                     |
| 5   | A `Form.of` state with a field not filled in yet failed to encode, so a page holding one broke.                                                          | The state encodes before it's filled in.                                                                                           |
| 6   | A headless `Ui.input` inside an input group (wrapped in a `display: contents` span) wasn't sized as the group's control.                                 | The group's CSS finds the control at any depth.                                                                                    |
| 7   | The headless date picker's popup opened invisible: its `.ui-popover` kept the closed popover's `opacity: 0` inside the positioner.                       | A `.ui-popover` in a `.ui-positioner` is shown in its box.                                                                         |
| 8   | The shell's command palette keyed its items by href only, so two groups linking the same page (or one page twice) gave duplicate keys and dropped items. | Items are keyed by group and href.                                                                                                 |
| 9   | `space db:seed` (and `migrate --seed`) in a Stack of several Apps imported `.space/db/<db>.ts`, which only `.space/<app>/db/` has.                       | The seed imports the App's own Db class from `.space/<app>/db/<db>.ts`.                                                            |
| 10  | A console command's or `space migrate`'s failure printed only the outer message ("Failed to execute statement"), not its cause.                          | `describeFailure` adds the cause chain (here, the UNIQUE violation behind it).                                                     |

## Design

Every item below is now settled:

| #   | Outcome                                                                                                           | Commits                            |
| --- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1   | `modules: [...]` in `App.make`: an App serves only those modules' server files; admin lists `workspaces`.         | c835747, 22c0648, 1c3a5f3          |
| 2   | `#space/db/<name>.ts` is shared by a Stack's Apps; mini-saas and `make:auth` import it.                           | 5961899, 96f073d, 7291033, 77d2c45 |
| 3   | The `uses is missing` error names the files that need each Resource.                                              | 1a6ac41                            |
| 4   | `Crypt.encrypted(..., { sensitive: true })` keeps the field out of JSON.                                          | a6b34f4, c1822b5                   |
| 5   | A Query param gets every segment of the path, so `ref: FindIssue` sees `workspace`.                               | 01ce018, b2f88cc                   |
| 6   | `remember: false` for a Feature that follows the data, such as a plan gate.                                       | 5860fa5                            |
| 7   | `Query.make` without `staleTime` names `staleTime` in the error.                                                  | b827112                            |
| 8   | `testApp`'s requests run on the test's clock, as `run` does.                                                      | 76fd8e2                            |
| 9   | `TooManyRequests` and `PayloadTooLarge` word their message from their fields.                                     | b8155af                            |
| 10  | `Shell.expire` closes the headless shell's toasts after their duration.                                           | fef7b5c, e6a3ef6                   |
| 11  | `access: "authenticated"` sends a visitor to `/login?to=`, and `make:auth`'s pages go back there.                 | b00f58a, b96e773                   |
| 12  | `space dev` serves the Stack's first App without `--app`.                                                         | 6b7e46f                            |
| 13  | The date picker's button is worded in the Page's Locale.                                                          | 2b73ef3                            |
| 14  | Testing says `networkidle` never settles with a live Query, and what to wait for.                                 | 76fd8e2                            |
| 15  | The dev mail log says where Observe previews the mail.                                                            | 3514689                            |
| 16  | `Ui.qrCode`: an SVG QR code, no dependency.                                                                       | 7ff97cb                            |
| 17  | `Ui.table` takes an `actions` column, and `Ui.confirmDialog` opens from the Model.                                | 11a5f63, 1b18a81, edae50f, c50503f |
| 18  | `space dev` warns when `APP_URL` isn't the address it serves; mini-shopify says 5173.                             | 6d7e05e, 1c052fe                   |
| 19  | The default error page links back to the home page. A `404.ts` route is left for later.                           | 48b5a14                            |
| 20  | The request's Locale wins over the head's `lang`; the template and examples drop `HtmlHead.lang`.                 | 94396eb, 1e0af91                   |
| 21  | Docs only: a type error can't tell `User.name` apart, so the guide says to use `columns` for `name` and `length`. | 764fd89                            |
| 22  | A seed runs in one transaction (not on D1) and may read its App's env variables.                                  | f1e47c2, 79f4ee7                   |
| 23  | `space check` warns (fails with `--stage`) when a libSQL database on Cloudflare has no URL.                       | 5d41573, 61c0f51                   |
| 24  | `space dev --app` on Cloudflare runs that App alone, with Observe if it reports there.                            | ede3f70                            |
| 25  | `Locale.remember(response, locale)` sets the cookie from the server; mini-saas's `/lang/:locale` uses it.         | 439e3ba, a32c67b                   |
| 26  | The CSRF docs lead with the default and the entry's `csrf`; mini-saas drops its middleware.                       | 171ff93, a70da25                   |

1. **Every App serves every module's `api.server.ts`.** The admin App never calls the
   users or issues Commands, yet its `uses` must list `AuthSecret`, `AuthMail`, `Emails`,
   `Work` and `FREE_PROJECTS` for them to typecheck. A module can't be one App's. Either
   let an App pick its modules (`modules: [...]` in `App.make`) or say so in the docs.
2. **A multi-App Stack has no shared db import.** Models in `modules/` import
   `#space/web/db/main.ts`: one App's file, for a database both Apps use. A
   `#space/db/main.ts` that's the same in each App would read better.
3. **The `uses` check doesn't see a Job's own needs from a dispatcher.** The admin App
   dispatches `PostWebhook` (it needed `queue:work`), but `ISSUE_WEBHOOK_URL`, which the
   Job's body reads, only showed up as missing once the web entry listed the Job. Right,
   since the Job runs in web, but the message ("uses is missing") doesn't say which file
   needed it, so finding why took a while.
4. **`Crypt.encrypted` fields can't be `Model.Sensitive`.** Its `json` is the plaintext, so
   an encrypted secret goes to the browser if a handler returns the row. The two-factor
   secret's comment says "never send a TwoFactor to the browser" instead.
5. **A Query param sees only its own segment.** `w/[workspace]/issues/[ref].ts` can bind
   `workspace: FindWorkspace`, but an issue Query param gets `{ ref }` only, not the
   workspace, so a nested resource can't be a Query param. The issue page loads it in
   `.queries` instead.
6. **A Feature stays as first decided.** Moving a workspace to pro didn't turn the board
   on until `Board.delete(workspace)`. Right for rollouts, surprising for a
   plan gate; `setPlan` forgets it.
7. **`Query.make` without `staleTime` gives a misleading error.** It names the last
   overload's missing `refreshOn`, not `staleTime`.
8. **`testApp`'s `run` and `rpc` see different clocks under `it.effect`.** `app.run`
   inherits the test's TestClock (time 0), while RPC handlers run on the real clock. A
   TOTP code made with `app.run(Totp.code(secret))` was refused by ConfirmTwoFactor;
   the account test uses `it.live`. One clock for both, whichever it is, would do.
9. **`TooManyRequests` has no message, but `error.message` typechecks.** Its only field is
   `retryAfterSeconds`; `message` is `""`, so the register page's `error.message` alert was
   empty and sign-up looked stuck. `lib/ui/refusal.ts` words each error instead. Give it a
   message ("Too many tries. Try again in N seconds"), or leave `message` off its type.
10. **The headless shell's toasts never close on their own.** The Datastar ones close after
    5 seconds. A page has to run a Command that sleeps and then dismisses (`lib/ui/toast.ts`).
    A `duration` on `Ui.shell`'s toasts, or the same 5 seconds, would do.
11. **No way back after sign-in.** `access: "authenticated"` sends a visitor to `/login`
    without the page they wanted, so an invite link was lost on the way through sign-up.
    The invite page is open to anyone and links to `/login?to=…`, which the login and
    register pages honor (`backTo` in `modules/users/visit.ts`). A `?to=` from the redirect,
    as Observe's own gate does, would make this the default.
12. **`space dev` in a Stack needs `--app`**, even to start the first App. It could start
    the first, or all of them.
13. **The headless date picker's trigger says "Choose date" in English** whatever the
    page's language, with no option to word it.
14. **Live queries keep a stream open**, so Playwright's `networkidle` never settles on a
    page with one. Only matters for tests that drive the browser; worth a line in Testing.
15. **The dev mail log shows only the subject.** To follow an invite or reset link in
    `space dev` you need Observe's mail view, behind `OBSERVE_TOKEN`. The log line could
    say "preview at http://localhost:4318/mail".
16. **No QR code for two-factor setup.** `Totp.uri` gives the `otpauth://` link, but Kit
    has nothing to draw it, so the account page shows the secret to copy and the link.
    A `Ui.qrCode` (an SVG, no dependency) would finish the setup screen.
17. **A table's columns must be row keys.** An actions column ("Remove", "Revoke") can't
    be added; `rowActions` puts them in a "…" menu. That menu can't open a confirm
    dialog, as `Ui.alertDialog` opens only through `Ui.openDialog(id)` attrs on a button
    (there's no `open` option a message could set). The settings page puts its remove
    button in the role cell for that reason.
18. **The examples' `.env.example` say `APP_URL=http://localhost:3000`, but `space dev` on
    Bun serves 5173**, so links in mail (invites, resets) pointed to a dead port. The
    mini-saas one now says 5173; mini-shopify's still says 3000. `space dev` could warn
    when `APP_URL`'s origin isn't the one it serves.
19. **A page refused for a resource the user can't see is a bare "404 Not Found / No such
    resource"**, without the shell or a way back. A removed member opening the workspace
    gets that. An app-wide not-found page (a `404.ts` route?) would help.

20. **The template pins `<html lang="en">`.** `app/head.ts` in `create-spacefn`'s template
    (and every example) has `HtmlHead.lang("en")`, which wins over the request's Locale, and
    the browser hydrates with the document's `lang`. So an App that adds a second language
    (`space locale:add fr`) renders and hydrates in English whatever the cookie says. mini-saas
    dropped the line, as spacefn writes `lang` itself. Drop it from the template too, or let
    the Locale win when the App has lang files.
21. **A Model's `name` column is `Function.name`.** `Workspace.name` is the class's name, so
    sorting by it needs `Workspace.columns.name.asc()`. A type error would be kinder than a
    string with no `.asc()`; or the docs could say that `columns` is the way for `name`,
    `length` and the like.
22. **A seed gets only its Db.** No Env, no queue: `database/main/seed.ts` couldn't call the
    workspaces module (it reads `FREE_PROJECTS`), so it writes the Models directly. It isn't
    run in a transaction either, so a run that fails half way leaves rows behind and the next
    one fails on a UNIQUE constraint.
23. **On Cloudflare, `driver: "libsql"` starts and then 500s.** `space dev` says "16
    succeeded", and every request fails with `DB_MAIN_URL ... Expected string`. `space check`
    or the deploy plan could say that a libSQL database on Cloudflare needs its URL, or
    suggest `d1`. With `driver: "d1"` the whole Stack ran locally and offline: sign-up,
    pages, the `lang` cookie and the queues' consumers.
24. **On Cloudflare, `space dev --app web` starts every App** (web, admin and Observe), where on
    Bun it starts only that one. Either is fine; the two should agree.
25. **`Locale.switch` works only in the browser.** It sets the cookie and reloads, and there's no
    Command or Page update to call it from. mini-saas switches with a plain link to an
    Endpoint (`/lang/:locale`) that sets the cookie and goes back.
26. **CSRF is on by default, which the middleware docs don't make obvious.** `app()` adds
    `csrf()` to every App unless `csrf: false`; the web App's `_middleware.ts` with
    `csrf({ cookie: "session" })` was written before finding that, and repeats the check.
    The CSRF section could lead with "on by default; `csrf` in `app()` to configure it".

## Docs

Every item below is now settled:

| #   | Outcome                                                                                                                   | Commits          |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 1   | The CLI reference, Auth and Several Apps list `make:auth --app`.                                                          | 97ad04d, 1e779e8 |
| 2   | The docs never said `emailVerifiedAt` (only OAuth's `emailVerified`, which is right); Auth now names `email_verified_at`. | 6eaf2eb          |
| 3   | Testing says `testApp(Admin)` boots that App, with no `--app`.                                                            | 97ad04d          |
| 4   | `FindTodo` has a `staleTime`; every `Query.make` in the docs has `staleTime` or `refreshOn`.                              | 2dcd66a          |
| 5   | I18n says a Stack of several Apps keeps Lang files in `app/<name>/lang/`.                                                 | 1769544          |
| 6   | I18n says a new key typechecks once `space dev` or `space gen` has run codegen.                                           | 45fdaba          |
| 7   | Kit posts a dropzone's files in a multipart form to an Endpoint, and says what it does without `onFiles`.                 | eadd01c, 05930d3 |
| 8   | Kit labels a `Ui.select` with `Ui.label`'s `for`, or `.attr("aria-label", ...)`.                                          | ab31c2f          |

1. CLI reference and the "Several Apps" page: `make:auth --app`.
2. The make:auth template writes `email_verified_at` (snake_case); the auth docs say
   `emailVerifiedAt`.
3. Testing: nothing says how to test a Stack of several Apps (`testApp(Web)` works).
4. Pages, `FindTodo`: the example `Query.make` has no `staleTime`, so it doesn't compile.
5. i18n says lang files go in `app/lang/`; in a Stack of several Apps it's `app/<app>/lang/`.
6. i18n: `Translation.load("ns")` returned `t` needs the generated keys (`space gen`) before a new
   key typechecks. Saying so next to the example saves a confusing type error.
7. Kit, Dropzone: the doc says to send the files to a Command, but RPC payloads can't
   carry `File`s. Post a native multipart form to an Endpoint instead (the issue page
   does), and say so; `Ui.dropzone` without `onFiles` is a label around a file input
   that does exactly that.
8. Kit, Select: there's no `label` option; give an `aria-label` with `.attr(...)`, or
   wrap it in a label. The docs show neither.
