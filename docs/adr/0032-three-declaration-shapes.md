# Three declaration shapes, each with one job

spacefn grew five ways to declare a thing. A reader should be able to tell what a declaration is from its shape alone, so there are three, and each has a rule:

- **`X.make(name, options)`** for Resources and other named declarations: `Queue.make`, `Bucket.make`, `Mailer.make`, `Inbox.make`, `Lock.make`, `RateLimit.make`, `Cache.make`, `Feature.make`, `SignedToken.make`, `Channel.make`, `Query.make`, `Command.make`, `Policy.make(Model, rules)`. Its verbs are methods on the value (ADR 0029).
- **`X.Class<T>(tag)(fields, options)`** for things that carry data and are encoded: Models, Jobs, Events, Mailables, Notifications. Their verbs are methods on the class too: `CompleteTodo.dispatch(...)`, `TodoCompleted.listen([...])`.
- **A fluent builder** for routes, whose name comes from the file path: `Page.make()...` and `Endpoint.get(...).handle(...)`.

New APIs pick one of the three. `Policy.for` becomes `Policy.make`, and `Listen.to(Event, listeners)` becomes `Event.listen(listeners)`.
