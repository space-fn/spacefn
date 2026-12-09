// The `*.md` module type, for any App that imports spacefn.
// oxlint-disable-next-line typescript/triple-slash-reference -- a wildcard module type is a script, which no import can load
/// <reference path="./md.d.ts" />
export {
	BadRequest,
	Conflict,
	Forbidden,
	formatSpaceError,
	httpStatus,
	isHttpError,
	NotFound,
	PayloadTooLarge,
	SpaceError,
	ServiceUnavailable,
	TooManyRequests,
	Unauthorized,
	UnsupportedMediaType,
	type HttpError,
} from "./errors.ts";
export {
	Docs,
	type DocsBundle,
	type DocsFile,
	type DocsInfo,
	type DocsOptions,
	type DocsSite,
} from "./docs.ts";
export { Env, type EnvInfo, type EnvVar } from "./env.ts";
export { Console, type ConsoleCommand, type ConsoleDefinition } from "./console.ts";
export type { ResourceId, Resource, ResourceInfo, ResourceKind } from "./resource.ts";
export {
	App,
	type AppDefinition,
	type AppRequirements,
	type MissingResources,
	type PlatformName,
	type PlatformRef,
	type RequirementsOf,
	type UnlistedResources,
} from "./apps.ts";
export type { ManifestDb, ManifestModule, ManifestRoute, SpaceManifest } from "./manifest.ts";
export * as Job from "./jobs/job-ns.ts";
export type { AnyJob } from "./jobs/job.ts";
export * as Event from "./jobs/event-ns.ts";
export { ListenerError, type AnyEvent, type Listening } from "./jobs/event.ts";
export { Schedule, type Scheduled, type ScheduleBuilder } from "./jobs/schedule.ts";
export {
	Inbox,
	Mail,
	Mailable,
	MailDriver,
	Mailer,
	MailError,
	MailOutbox,
	type AttachFromOptions,
	type AttachOptions,
	type CloudflareMailOptions,
	type MailableOptions,
	type MailableQueue,
	type MailerInfo,
	type MailerResource,
	type MailerShape,
	type MailMessage,
	type MailOutboxShape,
	type MailShape,
	type Recipients,
	type ResendOptions,
	type SentMail,
	type SesOptions,
	type SmtpOptions,
	InboxError,
	type AuthResult,
	type InboxHandler,
	type InboxInfo,
	type InboxOptions,
	type InboxResource,
	type ReceivedHeader,
	type ReceivedMail,
} from "./services/mail/index.ts";
export {
	Notification,
	NotificationError,
	type AnyNotification,
	type DeliveryName,
	type ListOptions,
	type NotificationClass,
	type NotificationQueue,
	type NotificationSendOptions,
	type PruneOptions,
	type RecipientModel,
	type RecipientOf,
	type SentNotification,
	type StoredData,
	type StoredNotification,
	type WebhookRequest,
} from "./notifications/index.ts";
export {
	Database,
	type DatabaseInfo,
	type DatabaseOptions,
	type DatabaseResource,
	type DbDriver,
} from "./db/resource.ts";
export * as Model from "./db/model/index.ts";
/** The Schema of a page of rows, for a Query's `success`: `Paginated.schema(Row)`. */
export { Paginated } from "./db/model/paginated.ts";
export * as Statement from "./db/statement.ts";
export {
	Migration,
	type Blueprint,
	type Column,
	type Dialect,
	type ForeignIdColumn,
	type SchemaBuilder,
} from "./sql/schema/index.ts";
export {
	Blob,
	BlobError,
	type BlobBody,
	type BlobDownloadOptions,
	type BlobListOptions,
	type BlobObject,
	type BlobPut,
	type BlobPutOptions,
	type BlobShape,
	type BlobStreamPutOptions,
	type BlobUpload,
	type OpenedBlob,
	type PresignedUpload,
} from "./services/blob.ts";
export {
	Bucket,
	type BucketInfo,
	type BucketOptions,
	type BucketPresignUploadOptions,
	type BucketResource,
	type BucketSignedUrlOptions,
	type BucketShape,
	type DirectUploads,
} from "./services/bucket.ts";
export {
	Bus,
	BusError,
	type BusShape,
	type PresenceEntry,
	type PresenceSignal,
} from "./services/bus.ts";
export * as Channel from "./realtime/channel-ns.ts";
export { Cache, type CacheDeclaration, type CacheOptions } from "./services/cache.ts";
export { Feature } from "./services/feature.ts";
export { Crypt, DecryptError } from "./services/crypt.ts";
export { Http, type HttpFake, type SentRequest } from "./services/http.ts";
export { Kv, KvError, type KvSetOptions, type KvShape } from "./services/kv.ts";
export {
	Queue,
	QueueError,
	type QueueHandle,
	type QueueInfo,
	type QueueOptions,
	type QueueResource,
	type QueueSendOptions,
	type QueueShape,
} from "./services/queue.ts";
export { cors, type CorsOptions } from "./http/cors.ts";
export { csrf, type CsrfOptions } from "./http/csrf.ts";
export { Input } from "./http/input.ts";
export { middleware, type HttpApp, type Middleware } from "./http/middleware.ts";
export {
	app,
	type AppOptions,
	type CloudflareOptions,
	type BunOptions,
	type SpaceApp,
} from "./app.ts";
export { resources } from "./app-layer.ts";
export { errorPage, type ErrorHandler } from "./http/respond.ts";
export { staticFiles } from "./http/static.ts";
export { telemetry } from "./telemetry.ts";
export { Upload, type UploadLimits } from "./http/multipart.ts";
export { Endpoint, type EndpointInput, type EndpointOptions, type Method } from "./http/route.ts";
export {
	Api,
	type ApiHandlers,
	type ApiOf,
	type ApiRegistry,
	type HandlerContext,
	type HandlerOf,
} from "./http/api.ts";
export { authenticated } from "./http/access.ts";
export {
	CurrentLocale,
	type KeyOf,
	Locale,
	type LocaleName,
	type Translate,
	Translation,
	type TranslationRegistry,
} from "./lang/lang.ts";
export type { DurationInput } from "./duration.ts";
export type { LocaleSource } from "./lang/locale.ts";
export { escapeHtml, html, Html, once, raw, TrustedHtml, type HtmlValue } from "./html.ts";
export { redirect, type RedirectOptions } from "./http/respond.ts";
export {
	Password,
	WeakPassword,
	type PasswordCheck,
	type PasswordOptions,
} from "./auth/password.ts";
export {
	Auth,
	type AuthService,
	type SessionOptions,
	type SessionPolicy,
	type TokenInfo,
	type TokenOptions,
	type UserModel,
} from "./auth/auth.ts";
export { ApiToken } from "./auth/api-token.ts";
export {
	clientAddress,
	clientNetwork,
	RateLimit,
	rateLimited,
	RateLimiterError,
	type RateLimitDeclaration,
	type RateLimitOptions,
} from "./services/rate-limiter.ts";
export {
	Lock,
	LockError,
	LockTaken,
	type LockDeclaration,
	type LockOptions,
	type LockShape,
	type WithOptions,
} from "./services/lock.ts";
export {
	Policy,
	type Before,
	type Loader,
	type Rule,
	type RuleInput,
	type ForUser,
	type Rules,
} from "./auth/policy.ts";
export { Role } from "./auth/role.ts";
export { InvalidToken, SignedToken, type TokenClaims } from "./auth/signed-token.ts";
export { base32Decode, base32Encode, Totp, type TotpCheck } from "./auth/totp.ts";
export {
	OAuth,
	OAuthError,
	oauthProvider,
	type OAuthClient,
	type OAuthProfile,
	type OAuthProvider,
	type OAuthProviderSpec,
} from "./auth/oauth.ts";
