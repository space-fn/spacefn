/**
 * The AWS **Platform**, for `infra/app.ts`: each App is a Lambda Function
 * behind a Function URL, built by Vite. Kv and RateLimiter are a DynamoDB
 * table, Blob and each bucket an S3 bucket, each queue an SQS queue, and the
 * schedule EventBridge rules. Its runtime half is `spacefn/aws/runtime`.
 *
 * ```ts
 * import { Aws } from "spacefn/aws";
 * export default Stack.make("shop", { platform: Aws, apps: [Web] });
 * ```
 *
 * The Function's role may only reach the resources its App uses (ADR 0003).
 */
import * as AWS from "@alchemy.run/aws";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Duration, Effect } from "effect";
import { SpaceError, type DurationInput } from "spacefn";
import { failedQueue, queueBinding } from "spacefn/internal/runtime";

import { awsCron } from "./aws-cron.ts";
import { awsInboxes } from "./aws-inbox.ts";
import { lambdaDir } from "./lambda-dir.ts";
import { neonProject } from "./neon.ts";
import { megabytes, type Size } from "./size.ts";
import { bindVariables, type DeployApp, type DeployConsumer, type Platform } from "./stack.ts";

/** How long a request, a queue batch or a scheduled task may run. */
const TIMEOUT = Duration.seconds(30);
/** Deliveries before SQS itself moves a message to the failed queue. */
const MAX_RECEIVES = 100;

export interface AwsOptions {
	/**
	 * The Function's memory, from `"128 MB"` to `"10240 MB"`, such as `"2 GB"`;
	 * Lambda gives CPU in proportion. Default `"1 GB"`.
	 */
	readonly memory?: Size;
	/**
	 * How long CloudWatch keeps each Function's logs, such as `"90 days"`;
	 * `"forever"` never expires them. Default `"30 days"`.
	 */
	readonly logRetention?: DurationInput | "forever";
}

const allow = (actions: readonly string[], resources: readonly unknown[]) => ({
	Effect: "Allow" as const,
	Action: [...actions],
	Resource: resources.map((arn) => Output.interpolate`${arn}`),
});

/**
 * Lets browsers PUT a presigned upload from any origin: each PUT carries a
 * signature for one key, type and size, so the origin adds nothing to check.
 */
const S3_UPLOAD_CORS = [
	{
		AllowedMethods: ["PUT"],
		AllowedOrigins: ["*"],
		AllowedHeaders: ["content-type"],
		MaxAgeSeconds: 3600,
	},
];

/**
 * The event source's `scalingConfig` for a queue's concurrency. Lambda runs at
 * least 2 batches of a queue at once, so `concurrency: 1` stops the deploy.
 */
export const awsScaling = ({ name, concurrency }: DeployConsumer) =>
	concurrency === undefined
		? Effect.succeed({})
		: concurrency < 2
			? Effect.fail(
					new SpaceError({
						code: "DEPLOY_QUEUE_CONCURRENCY",
						message: `Queue "${name}" has concurrency 1, and Lambda runs at least 2 of a queue's batches at once`,
						hint: "To run one Job per key at a time, make it a Unique job (`unique: { key, ttl }`); else set concurrency to 2 or more.",
					}),
				)
			: Effect.succeed({ scalingConfig: { MaximumConcurrency: concurrency } });

const deploy = (options: AwsOptions) => (app: DeployApp) =>
	Effect.gen(function* () {
		const stage = yield* Alchemy.Stage;
		// Kv and RateLimiter; `exp` is each item's expiry, in epoch seconds.
		const table = yield* app.shared(
			"KV",
			app.keep(
				AWS.DynamoDB.Table("KV", {
					partitionKey: "k",
					attributes: { k: "S" },
					billingMode: "PAY_PER_REQUEST",
					timeToLiveSpecification: { AttributeName: "exp", Enabled: true },
				}),
			),
		);
		const blob = yield* app.shared(
			"BLOB",
			app.keep(AWS.S3.Bucket("BLOB", { forceDestroy: false })),
		);
		const env: Record<string, unknown> = {
			SPACE_KV_TABLE: table.tableName,
			SPACE_BLOB_BUCKET: blob.bucketName,
			...app.variables,
			...(yield* bindVariables(app)),
		};
		const statements = [
			allow(
				["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:UpdateItem"],
				[table.tableArn],
			),
		];
		const buckets = [blob];
		const bucketsByBinding = new Map<string, AWS.S3.Bucket>();

		// One S3 bucket per bucket Resource, reachable only by the Apps that list it.
		// One that takes direct uploads lets browsers PUT the App's presigned URLs to it.
		for (const { binding, directUploads } of app.buckets) {
			const bucket = yield* app.shared(
				binding,
				app.keep(AWS.S3.Bucket(binding, directUploads ? { cors: S3_UPLOAD_CORS } : {})),
			);
			env[binding] = bucket.bucketName;
			buckets.push(bucket);
			bucketsByBinding.set(binding, bucket);
		}
		statements.push(
			allow(
				["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
				buckets.map((bucket) => Output.interpolate`${bucket.bucketArn}/*`),
			),
			allow(
				["s3:ListBucket"],
				buckets.map((bucket) => bucket.bucketArn),
			),
		);

		// A Mailer is an SES identity for its domain, which only the Apps that list it may send from.
		for (const { name: domain, binding } of app.mailers) {
			const identity = yield* app.shared(
				binding,
				AWS.SES.EmailIdentity(binding, { emailIdentity: domain }),
			);
			statements.push(allow(["ses:SendEmail", "ses:SendRawEmail"], [identity.identityArn]));
		}

		// A Neon project's URL, as DB_<NAME>_URL; a postgres database's comes from the deploy's env.
		for (const db of app.databases)
			if (db.driver === "neon")
				env[`${db.binding}_URL`] = (yield* neonProject(app, db)).connectionUri;

		// Queue names are unique per account and region, so they carry the Stack and stage.
		const prefix = `${app.stack}-${stage}-`.toLowerCase();
		env.SPACE_QUEUE_PREFIX = prefix;
		const queues = new Map<string, AWS.SQS.Queue>();
		const failedQueues = new Map<string, AWS.SQS.Queue>();
		for (const { name, binding } of [...app.queues, ...app.consumes]) {
			// Where the queue's given-up Jobs are kept, for as long as SQS keeps a message.
			const failed = yield* app.shared(
				`${binding}_FAILED`,
				AWS.SQS.Queue(`${binding}_FAILED`, {
					queueName: prefix + failedQueue(name),
					messageRetentionPeriod: Duration.days(14),
				}),
			);
			const queue = yield* app.shared(
				binding,
				AWS.SQS.Queue(binding, {
					queueName: prefix + name,
					// Longer than the Function's timeout, or Lambda refuses the consumer.
					visibilityTimeout: Duration.sum(TIMEOUT, Duration.seconds(30)),
					// The consumer gives a Job up itself, after its tries; this only stops a runaway.
					redrivePolicy: {
						deadLetterTargetArn: failed.queueArn as unknown as string,
						maxReceiveCount: MAX_RECEIVES,
					},
				}),
			);
			env[binding] = queue.queueUrl;
			queues.set(binding, queue);
			failedQueues.set(binding, failed);
		}
		const consumed = app.consumes.map(({ binding }) => queues.get(binding)!);
		// The consumer moves given-up Jobs there itself.
		const kept = app.consumes.map(({ name, binding }) => {
			const failed = failedQueues.get(binding)!;
			env[queueBinding(failedQueue(name))] = failed.queueUrl;
			return failed;
		});
		if (kept.length > 0)
			statements.push(
				allow(
					["sqs:SendMessage"],
					kept.map((queue) => queue.queueArn),
				),
			);
		if (queues.size > 0)
			statements.push(
				allow(
					["sqs:SendMessage", "sqs:ChangeMessageVisibility"],
					[...queues.values()].map((queue) => queue.queueArn),
				),
			);
		if (consumed.length > 0)
			statements.push(
				allow(
					["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"],
					consumed.map((queue) => queue.queueArn),
				),
			);

		// `vite build` wrote the Function and its client files there; `space deploy` runs it first.
		const fn = yield* app.own("Function", (id) =>
			AWS.Lambda.Function(id, {
				main: `${lambdaDir(app.out)}/index.js`,
				bundle: false,
				handler: "handler",
				functionUrl: true,
				timeout: TIMEOUT,
				// Only the schedule invokes it asynchronously. A retry would run every task of the cron
				// again, those that succeeded too; a task that failed waits for its next time.
				eventInvokeConfig: { maximumRetryAttempts: 0 },
				memorySize: options.memory ? megabytes(options.memory) : 1024,
				// Lambda's own log group never expires.
				logging: { retention: options.logRetention ?? "30 days" },
				env,
			}),
		);
		yield* fn.bind("SpaceResources", { policyStatements: statements });

		for (const consumer of app.consumes) {
			const scaling = yield* awsScaling(consumer);
			yield* app.own(`${consumer.binding}_CONSUMER`, (id) =>
				AWS.Lambda.EventSourceMapping(id, {
					functionName: fn.functionName,
					eventSourceArn: queues.get(consumer.binding)!.queueArn,
					batchSize: 10,
					...scaling,
					// A message its Job retries comes back on its own, not with the whole batch.
					functionResponseTypes: ["ReportBatchItemFailures"],
				}),
			);
		}

		for (const [index, cron] of app.crons.entries()) {
			const rule = yield* app.own(`Schedule${index}`, (id) =>
				AWS.EventBridge.Rule(id, {
					scheduleExpression: awsCron(cron),
					targets: [
						{
							Id: "spacefn",
							Arn: fn.functionArn,
							Input: JSON.stringify({ spacefn: "schedule", cron }),
						},
					],
				}),
			);
			yield* app.own(`Schedule${index}Invoke`, (id) =>
				AWS.Lambda.Permission(id, {
					action: "lambda:InvokeFunction",
					functionName: fn.functionName,
					principal: "events.amazonaws.com",
					sourceArn: rule.ruleArn,
				}),
			);
		}

		yield* awsInboxes(app, {
			functionName: fn.functionName,
			functionArn: fn.functionArn,
			buckets: bucketsByBinding,
		});

		return { url: fn.functionUrl };
	});

/** Lambda's memory range, in MB. */
const LAMBDA_MEMORY = { min: 128, max: 10240 };

const make = (options: AwsOptions = {}): Platform => {
	const memory = options.memory && megabytes(options.memory);
	if (memory && (memory < LAMBDA_MEMORY.min || memory > LAMBDA_MEMORY.max))
		throw new Error(
			`Aws.make({ memory: "${options.memory}" }): a Lambda Function has 128 MB to 10240 MB.`,
		);
	return {
		name: "aws",
		providers: () => AWS.providers(),
		// Deploy state on this machine, in .alchemy/. Pass Stack.make a shared `state` to deploy from CI.
		state: () => Alchemy.localState(),
		deploy: deploy(options),
	};
};

/** The AWS Platform; `Aws.make({ memory, logRetention })` sizes the Functions and keeps their logs longer. */
export const Aws: Platform & { readonly make: typeof make } = { ...make(), make };
