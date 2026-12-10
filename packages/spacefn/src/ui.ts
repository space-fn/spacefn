/**
 * `spacefn/ui`: Pages, Queries and Commands, and what the generated Effect UI
 * app (`.space/ui/`) uses in the browser and on the server. A page is a file
 * in `app/routes/` whose default export is a `Page`:
 *
 * ```ts
 * // app/routes/users/[id].ts
 * import { Page } from "spacefn/ui";
 * import { FindUser } from "../../api.ts";
 *
 * export default Page.params({ id: FindUser })
 *   .access("authenticated")
 *   .make({
 *     init: () => ({}),
 *     update: ($) => $.model,
 *     view: (h) => h.h1(h.props.params.id.name),
 *   });
 * ```
 *
 * Queries and Commands are declared in an `api.ts` with `Query.make` and
 * `Command.make`, and implemented in the `api.server.ts` beside it with
 * `Api.handle` from `spacefn`.
 */
import type { Component } from "effect/ui";

export type { ApiModule } from "./ui/api.ts";
export type { Ability, Access, Check, EventTag, ModuleName, Register, User } from "./ui/access.ts";
export { Role } from "./auth/role.ts";
export { Command, FieldErrors, Query } from "./ui/define.ts";
export * as Channel from "./realtime/channel-ns.ts";
import { topic as notificationTopic } from "./notifications/topic.ts";
/** For a live Query's `refreshOn`: `({ user }) => [Notification.topic(user)]`. */
export const Notification = { topic: notificationTopic } as const;
import { topic as eventTopic } from "./jobs/event-topic.ts";
/** For a live Query's `refreshOn`: `({ payload }) => [Event.topic("IssuesChanged", payload.workspace)]`. */
export const Event = { topic: eventTopic } as const;
export { Form, type FormOptions } from "./ui/form.ts";
export { Page, type PageBuilder, type PageTranslations } from "./ui/page.ts";
export { Locale, Translation, type Translate } from "./lang/lang.ts";
/** The errors a Query or Command can declare: browser-safe, so `api.ts` imports them from here. */
export {
	BadRequest,
	Conflict,
	Forbidden,
	NotFound,
	PayloadTooLarge,
	ServiceUnavailable,
	TooManyRequests,
	Unauthorized,
	UnsupportedMediaType,
} from "./errors.ts";

/** The Schema of a page of rows, for a Query's `success`: `Paginated.schema(IssueRow)`. */
export { Paginated } from "./db/model/paginated.ts";

/** A page: any component; its requirements surface in the app's. */
export type UiPage<R = any> = Component.Mountable<any, any, R>;
