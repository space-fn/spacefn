import { Cause, Context, Effect, Logger, type LogLevel, Option, Tracer } from "effect";

/** Effect's levels as Laravel Cloud's Logs tab (and Monolog) names them. */
const LEVELS: Record<LogLevel.LogLevel, string> = {
	All: "debug",
	Trace: "debug",
	Debug: "debug",
	Info: "info",
	Warn: "warning",
	Error: "error",
	Fatal: "critical",
	None: "debug",
};

const text = (part: unknown) => (typeof part === "string" ? part : JSON.stringify(part));

/**
 * One log as one JSON line: `time`, `level` and `message`, the `trace_id`
 * and `span_id` of the span it was written in, its `annotations`, and for a
 * failure the pretty `cause` with its stack.
 */
export const formatJsonLine = Logger.make((options): string => {
	const log = Logger.formatStructured.log(options);
	const span = Option.filter(
		Context.getOption(options.fiber.context, Tracer.ParentSpan),
		(span) => span._tag === "Span",
	);
	return JSON.stringify({
		time: log.timestamp,
		level: LEVELS[options.logLevel],
		message: Array.isArray(log.message) ? log.message.map(text).join(" ") : text(log.message),
		...(Option.isSome(span) ? { trace_id: span.value.traceId, span_id: span.value.spanId } : {}),
		...(Object.keys(log.annotations).length > 0 ? { annotations: log.annotations } : {}),
		...(log.cause ? { cause: log.cause } : {}),
	});
});

/**
 * Logs to stdout as {@link formatJsonLine}, for whatever collects a deployed
 * App's output, as Laravel Cloud's Logs tab does.
 */
export const jsonLogs = Logger.layer([Logger.withConsoleLog(formatJsonLine)]);

/** Logs `message` at `info` as a JSON line outside the App's runtime, as when it starts listening. */
export const logInfo = (message: string) =>
	Effect.runSync(Effect.logInfo(message).pipe(Effect.provide(jsonLogs)));

/**
 * Logs `message` at `error` as a JSON line outside the App's runtime, as
 * when its services didn't start, with `error`'s pretty cause when given.
 */
export const logFailure = (message: string, error?: unknown) =>
	Effect.runSync(
		(error === undefined
			? Effect.logError(message)
			: Effect.logError(message, Cause.isCause(error) ? error : Cause.die(error))
		).pipe(Effect.provide(jsonLogs)),
	);
