# Roles and Policies: one permission layer, roles as plain names

Apps get reusable per-Model authorization. A Policy (`Policy.for(Post, { before, view, update, delete })`) is the only place that decides who may do what to a Model. Its `can` returns an ordinary Check, so it plugs into the `access` that exists now, with no second checking path.

- **Roles are names, not grants.** They live in a JSON `roles` column on `users`, which `make:auth` writes, and they're typed through `Register.roles`. A Role does nothing until a Policy rule checks it with `Role.has`. Spacefn ships no role-to-permission table, so there is one vocabulary to read, not two that have to agree.
- **Per-team roles are the App's own data.** A team member's role is a membership Model, as in ADR 0019, and Policy rules read it. Spacefn ships no `user_roles` table and has no tenant concept.
- **Policy Actions are not API token Abilities.** An Action (`update`) is typed from the Policy's keys. An Ability (`posts:write`) is what a token was granted. A rule that should respect a token's scope calls `Auth.can` itself.
- **Policies decide only for signed-in users.** A rule's `user` is always set, and nobody signed in is denied. Content guests can see uses `"anyone"` access and filters in its query.
- **`before` returns `true`, `false` or `undefined`.** `undefined` falls through to the Action. An Action the Policy doesn't declare is a type error, not a runtime deny.
- **The Model is loaded twice on a Command.** `can`'s loader runs inside `access`, and the handler loads the Model again. Access stays a yes/no answer that hands nothing to the handler. Pages pass their already-loaded params.
- **There are no Gates.** A check that isn't about a Model is a plain Check in `access`.

## Considered options

- A `user_roles` table, or roles per team: rejected. Most Apps need either global roles or the App's own membership Model, and a framework table would fit neither well.
- Roles that grant permissions (`Role.grants("editor", ["posts:update"])`): rejected. It adds a second layer beside Policies that the two would have to keep in step.
- Reusing token Abilities as Policy Actions: rejected. A token's scope and a rule about a row answer different questions.
- Passing the loaded Model from `access` to the handler: rejected for now. It would turn Access from a check into a loader.
- A `space check` warning when a Command writes a Model with `"authenticated"` access only: dropped, because "writes the Model" can't be detected reliably.
