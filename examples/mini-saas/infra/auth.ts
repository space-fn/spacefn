// What the users module needs beside its database: add these to the App's `uses` in infra/app.ts.
import { Env, Queue } from "spacefn";

/** Signs the links in verification and password-reset mail. 32+ random characters: `openssl rand -base64 32`. */
export const AuthSecret = Env.secret("AUTH_SECRET");
/**
 * Where the links in mail point: the App's own address, with no slash at the end.
 * It has no default, so a deploy that forgot it fails at boot and doesn't mail links to localhost.
 */
export const AppUrl = Env.string("APP_URL");
/** The users module's mail, sent by Jobs so a slow provider doesn't hold a request. */
export const AuthMail = Queue.make("auth-mail");
