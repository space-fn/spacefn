# Notifications: Deliveries retried one by one, any Model as Recipient, per-user live topics

A **Notification** tells a **Recipient** something through one or more **Deliveries** (`mail`, `database`, `webhook`). It is queued by default, through one built-in Job, `Notify.job({ queue, notifications, database? })`.

- **Each Delivery is its own dispatch.** A webhook that fails must not resend the mail on retry, so the job dispatches one run per Delivery. Mail uses the idempotency key `<notification id>/mail`, and the database row is keyed by the notification id, so a retry does nothing twice.
- **Any Model can be a Recipient.** A Notification declares `for: User` (or `Team`), which types `to` everywhere. The table stores `recipient_type` and `recipient_id`, not a `user_id`.
- **"Delivery", not "channel".** Gap 10's Realtime channels take that word.
- **Live Queries learn per-user topics:** `refreshOn: ({ user }) => [Notifications.topic(user)]`. A send then re-runs only its Recipient's open bells. With a global Event tag, every open bell in the app would query again on every send.
- **A stored notification has the Kit bell's item shape** (`title`, `body?`, `href?`, `icon?`), so stored rows render with no mapping.
- **Preferences, pruning and Slack formatting belong to the app.** `via(n, to)` gets the Recipient row, so turning off email is a condition there. `Notifications.prune` is scheduled by the app. Slack is a `webhook` with a body.

## Considered options

- Inline by default: rejected, since a slow webhook would hold up the request that sent it.
- A `user_id` column: rejected, since a team or an organization can be told things too.
- A global "notification sent" Event for the bell: rejected for the reason above.
- A real-time toast: deferred to gap 10's channels.
