// The dashboard's Queries and Commands. The gate in routes/_middleware.ts lets only
// those who may view Observe this far, so each is open to "anyone" past it.
import { Schema } from "effect";
import { Command, Query } from "spacefn/ui";

/** How often a screen fetches its data again while it is open. */
const Refresh = "5 seconds";

const Attributes = Schema.Record(Schema.String, Schema.Unknown);

/** How far back a screen looks, in hours. */
const Window = { hours: Schema.Number };

export const Span = Schema.Struct({
	traceId: Schema.String,
	spanId: Schema.String,
	parentId: Schema.NullOr(Schema.String),
	app: Schema.String,
	name: Schema.String,
	start: Schema.Number,
	duration: Schema.Number,
	error: Schema.Boolean,
	errorType: Schema.NullOr(Schema.String),
	errorMessage: Schema.NullOr(Schema.String),
	stack: Schema.NullOr(Schema.String),
	attributes: Attributes,
});
export type Span = typeof Span.Type;

export const Log = Schema.Struct({
	time: Schema.Number,
	app: Schema.String,
	level: Schema.String,
	message: Schema.String,
	traceId: Schema.NullOr(Schema.String),
	spanId: Schema.NullOr(Schema.String),
	attributes: Attributes,
});
export type Log = typeof Log.Type;

/** Latency of a name or an App over the window, from the hourly rollups. */
export const Summary = Schema.Struct({
	app: Schema.String,
	name: Schema.String,
	count: Schema.Number,
	errors: Schema.Number,
	avg: Schema.Number,
	p50: Schema.Number,
	p95: Schema.Number,
	p99: Schema.Number,
});
export type Summary = typeof Summary.Type;

export const Hour = Schema.Struct({
	hour: Schema.Number,
	count: Schema.Number,
	errors: Schema.Number,
});

export const About = Query.make("About", {
	success: Schema.Struct({
		dev: Schema.Boolean,
		store: Schema.String,
		sample: Schema.Number,
		platform: Schema.String,
		token: Schema.Boolean,
	}),
	access: "anyone",
	staleTime: "forever",
});

export const Overview = Query.make("Overview", {
	payload: Window,
	success: Schema.Struct({
		apps: Schema.Array(Summary),
		names: Schema.Array(Summary),
		hours: Schema.Array(Hour),
		openExceptions: Schema.Number,
	}),
	access: "anyone",
	staleTime: "2 seconds",
	refetchInterval: Refresh,
});

export const Requests = Query.make("Requests", {
	payload: { ...Window, search: Schema.String, errorsOnly: Schema.Boolean },
	success: Schema.Array(Span),
	access: "anyone",
	staleTime: "2 seconds",
	refetchInterval: Refresh,
});

export const Trace = Query.make("Trace", {
	payload: { traceId: Schema.String },
	success: Schema.Struct({ spans: Schema.Array(Span), logs: Schema.Array(Log) }),
	access: "anyone",
	staleTime: "2 seconds",
});

export const ExceptionStatus = Schema.Literals(["open", "resolved", "ignored"]);

export const ExceptionGroup = Schema.Struct({
	fingerprint: Schema.String,
	app: Schema.String,
	type: Schema.String,
	message: Schema.String,
	frame: Schema.NullOr(Schema.String),
	stack: Schema.NullOr(Schema.String),
	count: Schema.Number,
	firstSeen: Schema.Number,
	lastSeen: Schema.Number,
	lastTraceId: Schema.NullOr(Schema.String),
	/** The page a browser's exception last came from. */
	lastUrl: Schema.NullOr(Schema.String),
	status: ExceptionStatus,
});
export type ExceptionGroup = typeof ExceptionGroup.Type;

export const Exceptions = Query.make("Exceptions", {
	payload: { status: ExceptionStatus },
	success: Schema.Array(ExceptionGroup),
	access: "anyone",
	staleTime: "2 seconds",
	refetchInterval: Refresh,
});

/** Marks an Exception group resolved, ignored, or open again. */
export const SetExceptionStatus = Command.make("SetExceptionStatus", {
	payload: { fingerprint: Schema.String, status: ExceptionStatus },
	access: "anyone",
	invalidates: () => [Exceptions, Overview],
});

export const SqlStatement = Schema.Struct({
	statement: Schema.String,
	count: Schema.Number,
	errors: Schema.Number,
	avg: Schema.Number,
	max: Schema.Number,
	total: Schema.Number,
});

/** The same statement run many times in one trace: an N+1. */
export const Repeated = Schema.Struct({
	traceId: Schema.String,
	request: Schema.String,
	statement: Schema.String,
	times: Schema.Number,
});

/**
 * Where a report read from the newest rows up to its limit begins: `null` when
 * it covers the whole window, else the time of the oldest row it read.
 */
export const CoversFrom = Schema.NullOr(Schema.Number);

export const SqlQueries = Query.make("SqlQueries", {
	payload: Window,
	success: Schema.Struct({
		slowest: Schema.Array(SqlStatement),
		repeated: Schema.Array(Repeated),
		coversFrom: CoversFrom,
	}),
	access: "anyone",
	staleTime: "2 seconds",
	refetchInterval: Refresh,
});

/** Jobs or Schedule runs: their rollups, and the latest runs. */
export const Runs = Query.make("Runs", {
	payload: { ...Window, kind: Schema.Literals(["Job", "Schedule", "Event"]) },
	success: Schema.Struct({ summary: Schema.Array(Summary), recent: Schema.Array(Span) }),
	access: "anyone",
	staleTime: "2 seconds",
	refetchInterval: Refresh,
});

export const Mail = Schema.Struct({
	time: Schema.Number,
	app: Schema.String,
	to: Schema.String,
	cc: Schema.String,
	subject: Schema.String,
	html: Schema.String,
	attachments: Schema.Array(
		Schema.Struct({ filename: Schema.String, contentType: Schema.String, size: Schema.Number }),
	),
	traceId: Schema.NullOr(Schema.String),
});

/** The mail the Platform's Mail kept: `space dev` only. */
export const Mails = Query.make("Mails", {
	success: Schema.Array(Mail),
	access: "anyone",
	staleTime: "2 seconds",
	refetchInterval: Refresh,
});

/** In `space dev`, a mail to the App's Inboxes; answers with what the handler did. */
export const SendTestMail = Command.make("SendTestMail", {
	payload: { to: Schema.String, from: Schema.String, subject: Schema.String, text: Schema.String },
	success: Schema.String,
	access: "anyone",
	invalidates: () => [Mails],
});

export const Logs = Query.make("Logs", {
	payload: { ...Window, search: Schema.String, level: Schema.String },
	success: Schema.Array(Log),
	access: "anyone",
	staleTime: "2 seconds",
	refetchInterval: Refresh,
});

export const Metric = Schema.Struct({
	name: Schema.String,
	app: Schema.String,
	/** The series' attributes, `key=value` in key order; one series per set. */
	labels: Schema.String,
	kind: Schema.String,
	last: Schema.Number,
	points: Schema.Array(Schema.Struct({ time: Schema.Number, value: Schema.Number })),
});

export const Metrics = Query.make("Metrics", {
	payload: Window,
	success: Schema.Struct({ series: Schema.Array(Metric), coversFrom: CoversFrom }),
	access: "anyone",
	staleTime: "5 seconds",
	refetchInterval: Refresh,
});
