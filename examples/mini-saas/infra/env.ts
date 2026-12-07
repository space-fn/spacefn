import { Crypt, Env } from "spacefn";

/** Encrypts each user's two-factor secret: `space key:generate`. */
export const AppKey = Crypt.Key;
/** Old keys that still decrypt, after `space key:generate --rotate`. */
export const AppPreviousKeys = Crypt.PreviousKeys;
/** How many projects the free plan allows. */
export const FreeProjects = Env.int("FREE_PROJECTS", { default: 3 });
/** Who may sign in to the admin App, as `Authorization: Bearer`. */
export const AdminToken = Env.secret("ADMIN_TOKEN");
/** Where issue changes are POSTed as JSON, if anywhere. */
export const IssueWebhook = Env.string("ISSUE_WEBHOOK_URL", { optional: true });
