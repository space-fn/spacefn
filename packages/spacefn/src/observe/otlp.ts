// OTLP/HTTP JSON, as Effect's exporters and any OpenTelemetry SDK send it, read into flat rows.

/** Any attribute value, flattened: arrays and maps become JSON-friendly values. */
export type AttributeValue =
	| string
	| number
	| boolean
	| null
	| readonly AttributeValue[]
	| Attributes;
export interface Attributes {
	readonly [key: string]: AttributeValue;
}

export interface SpanRow {
	readonly traceId: string;
	readonly spanId: string;
	readonly parentId: string | null;
	readonly app: string;
	readonly platform: string;
	readonly name: string;
	/** OTLP's kind: 1 internal, 2 server, 3 client, 4 producer, 5 consumer. */
	readonly kind: number;
	/** Start, in milliseconds since the epoch. */
	readonly start: number;
	/** In milliseconds, with fractions. */
	readonly duration: number;
	readonly error: boolean;
	readonly errorType: string | null;
	readonly errorMessage: string | null;
	readonly stack: string | null;
	readonly attributes: Attributes;
}

export interface LogRow {
	readonly time: number;
	readonly app: string;
	readonly platform: string;
	readonly level: string;
	readonly message: string;
	readonly traceId: string | null;
	readonly spanId: string | null;
	readonly attributes: Attributes;
}

export interface MetricRow {
	readonly time: number;
	readonly app: string;
	readonly platform: string;
	readonly name: string;
	readonly kind: "sum" | "gauge" | "histogram";
	/** The sum's or gauge's value; a histogram's sum. */
	readonly value: number;
	/** A histogram's count, else 1. */
	readonly count: number;
	readonly attributes: Attributes;
}

/** What `/v1/client` takes from a browser: one exception of a Page. */
export interface ClientException {
	readonly app: string;
	readonly type: string;
	readonly message: string;
	readonly stack: string | null;
	readonly url: string;
	readonly time: number;
}

type Json = Record<string, any>;

const value = (input: Json | undefined): AttributeValue => {
	if (!input) return null;
	if ("stringValue" in input) return String(input.stringValue);
	if ("boolValue" in input) return Boolean(input.boolValue);
	if ("intValue" in input) {
		// An int64, sent as its digits: past 2^53 a Number would round it, so keep the digits.
		const int = Number(input.intValue);
		return Number.isSafeInteger(int) ? int : String(input.intValue);
	}
	if ("doubleValue" in input) return Number(input.doubleValue);
	if ("arrayValue" in input) return ((input.arrayValue?.values ?? []) as Json[]).map(value);
	if ("kvlistValue" in input) return attributes(input.kvlistValue?.values);
	if ("bytesValue" in input) return String(input.bytesValue);
	return null;
};

export const attributes = (list: readonly Json[] | undefined): Attributes => {
	const out: Record<string, AttributeValue> = {};
	for (const { key, value: v } of list ?? []) out[key] = value(v);
	return out;
};

/** Nanoseconds since the epoch, as OTLP sends them (a string), in milliseconds. */
const millis = (nanos: unknown) => {
	if (nanos === undefined || nanos === null || nanos === "") return 0;
	const text = typeof nanos === "string" ? nanos : JSON.stringify(nanos);
	// Past 2^53 nanoseconds a Number loses precision, so split off the milliseconds.
	return text.length > 6
		? Number(text.slice(0, -6)) + Number(text.slice(-6)) / 1e6
		: Number(text) / 1e6;
};

/** The milliseconds from one OTLP time to a later one, exact to the nanosecond. */
const elapsed = (from: unknown, to: unknown) => {
	try {
		const nanos = (time: unknown) =>
			BigInt(typeof time === "string" || typeof time === "number" ? time : 0);
		return Math.max(0, Number(nanos(to) - nanos(from)) / 1e6);
	} catch {
		return Math.max(0, millis(to) - millis(from));
	}
};

/** OTLP JSON ids are hex; some SDKs send base64. Either way, lowercase hex. */
const id = (input: unknown): string | null => {
	if (typeof input !== "string" || input === "") return null;
	if (/^[0-9a-fA-F]+$/.test(input)) return /^0+$/.test(input) ? null : input.toLowerCase();
	try {
		return Array.from(atob(input), (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
	} catch {
		return null;
	}
};

const str = (v: AttributeValue | undefined) => (typeof v === "string" ? v : undefined);

/** The App and Platform a batch comes from, from its resource. */
const source = (resource: Json | undefined) => {
	const attrs = attributes(resource?.attributes);
	return {
		app: str(attrs.app) ?? str(attrs["service.name"]) ?? "unknown",
		platform: str(attrs.platform) ?? "unknown",
		instance: str(attrs["service.instance.id"]),
	};
};

/**
 * `decode(body)`, or nothing when the body is JSON but not OTLP's shape (`null`,
 * a span that is no object, attributes that are no list): the decoders read
 * what an exporter sends and throw on anything else.
 */
export const tryDecode = <A>(decode: (body: any) => A, body: unknown): A | undefined => {
	try {
		return decode(body);
	} catch {
		return undefined;
	}
};

export const decodeTraces = (body: Json): SpanRow[] => {
	const rows: SpanRow[] = [];
	for (const resourceSpans of body.resourceSpans ?? []) {
		const { app, platform } = source(resourceSpans.resource);
		for (const scope of resourceSpans.scopeSpans ?? [])
			for (const span of scope.spans ?? []) {
				const start = millis(span.startTimeUnixNano);
				const exception = (span.events ?? []).find((e: Json) => e.name === "exception");
				const thrown = exception ? attributes(exception.attributes) : {};
				const error = span.status?.code === 2 || span.status?.code === "STATUS_CODE_ERROR";
				rows.push({
					traceId: id(span.traceId) ?? "",
					spanId: id(span.spanId) ?? "",
					parentId: id(span.parentSpanId),
					app,
					platform,
					name: String(span.name ?? ""),
					kind: typeof span.kind === "number" ? span.kind : 1,
					start,
					duration: elapsed(span.startTimeUnixNano, span.endTimeUnixNano),
					error,
					errorType: error ? (str(thrown["exception.type"]) ?? "Error") : null,
					errorMessage: error
						? (str(thrown["exception.message"]) ?? span.status?.message ?? null)
						: null,
					stack: error ? (str(thrown["exception.stacktrace"]) ?? null) : null,
					attributes: attributes(span.attributes),
				});
			}
	}
	return rows.filter((row) => row.traceId && row.spanId);
};

const LEVELS: readonly [number, string][] = [
	[21, "FATAL"],
	[17, "ERROR"],
	[13, "WARN"],
	[9, "INFO"],
	[5, "DEBUG"],
	[1, "TRACE"],
];

export const decodeLogs = (body: Json): LogRow[] => {
	const rows: LogRow[] = [];
	for (const resourceLogs of body.resourceLogs ?? []) {
		const { app, platform } = source(resourceLogs.resource);
		for (const scope of resourceLogs.scopeLogs ?? [])
			for (const record of scope.logRecords ?? []) {
				const message = value(record.body);
				const severity = Number(record.severityNumber ?? 9);
				rows.push({
					// A time of 0 means unset: then when it was observed, or else when it arrived.
					time: millis(record.timeUnixNano) || millis(record.observedTimeUnixNano) || Date.now(),
					app,
					platform,
					level: (
						record.severityText ||
						LEVELS.find(([n]) => severity >= n)?.[1] ||
						"INFO"
					).toUpperCase(),
					message: typeof message === "string" ? message : JSON.stringify(message),
					traceId: id(record.traceId),
					spanId: id(record.spanId),
					attributes: attributes(record.attributes),
				});
			}
	}
	return rows;
};

export const decodeMetrics = (body: Json): MetricRow[] => {
	const rows: MetricRow[] = [];
	for (const resourceMetrics of body.resourceMetrics ?? []) {
		const { app, platform, instance } = source(resourceMetrics.resource);
		// Each instance sends its own cumulative totals: mixed into one series, they would
		// read as a counter that jumps up and down.
		const own: Attributes = instance === undefined ? {} : { "service.instance.id": instance };
		for (const scope of resourceMetrics.scopeMetrics ?? [])
			for (const metric of scope.metrics ?? []) {
				const kind = metric.sum
					? "sum"
					: metric.gauge
						? "gauge"
						: metric.histogram
							? "histogram"
							: undefined;
				if (!kind) continue;
				for (const point of metric[kind].dataPoints ?? []) {
					const value = pointValue(kind, point);
					// NaN or ±Infinity (JSON's null) is no reading: storing 0 would invent one.
					if (!Number.isFinite(value)) continue;
					rows.push({
						time: millis(point.timeUnixNano),
						app,
						platform,
						name: String(metric.name),
						kind,
						value,
						count: kind === "histogram" ? Number(point.count ?? 0) : 1,
						attributes: { ...attributes(point.attributes), ...own },
					});
				}
			}
	}
	return rows;
};

/**
 * A data point's value; a histogram's is its sum. One it doesn't have, as a histogram
 * of negative values may not, or `null`, as JSON writes NaN, is NaN: no reading.
 */
const pointValue = (kind: MetricRow["kind"], point: Json) => {
	const raw = kind === "histogram" ? point.sum : "asDouble" in point ? point.asDouble : point.asInt;
	return raw === null || raw === undefined ? Number.NaN : Number(raw);
};
