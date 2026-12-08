/**
 * Inboxes on AWS: a receipt rule per Inbox stores each mail in the Inbox's
 * bucket under `incoming/`, then invokes the Function, which reads it there
 * (`spacefn/aws/inbox`). SES takes mail only for verified domains, in the
 * regions where it receives, and has one active rule set per account and
 * region: the Stack stage's own.
 */
import * as AWS from "@alchemy.run/aws";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Effect } from "effect";
import { SpaceError } from "spacefn";
import { bucketBinding, mailerBinding } from "spacefn/internal/runtime";

import type { DeployApp, DeployInbox } from "./stack.ts";

/** Where the receipt rule puts each mail; the Function deletes it once the Inbox has kept it. */
const INCOMING = "incoming/";

/** The regions where SES receives mail. */
export const SES_RECEIVING_REGIONS: readonly string[] = [
	"us-east-1",
	"us-east-2",
	"us-west-1",
	"us-west-2",
	"ca-central-1",
	"sa-east-1",
	"eu-west-1",
	"eu-west-2",
	"eu-west-3",
	"eu-central-1",
	"eu-south-1",
	"eu-north-1",
	"il-central-1",
	"ap-south-1",
	"ap-northeast-1",
	"ap-northeast-2",
	"ap-northeast-3",
	"ap-southeast-1",
	"ap-southeast-2",
	"ap-southeast-3",
];

/** Fails the deploy of an Inbox to a region where SES doesn't receive mail. */
export const sesReceives = (region: string, inbox: Pick<DeployInbox, "name">) =>
	SES_RECEIVING_REGIONS.includes(region)
		? Effect.void
		: Effect.fail(
				new SpaceError({
					code: "DEPLOY_INBOX_REGION",
					message: `Inbox ${inbox.name} can't receive mail in ${region}: SES receives mail only in some regions`,
					file: "infra/",
					hint: `Deploy to one of ${SES_RECEIVING_REGIONS.join(", ")} (AWS_REGION).`,
				}),
			);

/** The parts of the deployed Function and buckets the Inboxes need. */
export interface AwsInboxTargets {
	readonly functionName: Output.Output<string>;
	readonly functionArn: Output.Output<string>;
	/** The App's S3 buckets, by binding. */
	readonly buckets: ReadonlyMap<string, AWS.S3.Bucket>;
}

/** The SES receipt rules, bucket policies and invoke permission of `app`'s Inboxes. */
export const awsInboxes = (app: DeployApp, targets: AwsInboxTargets) =>
	Effect.gen(function* () {
		if (app.inboxes.length === 0) return;
		const { region, accountId } = yield* AWS.AWSEnvironment.current;
		for (const inbox of app.inboxes) yield* sesReceives(region, inbox);
		const stage = yield* Alchemy.Stage;

		// One rule set for the Stack's stage, made the account's active one in this region.
		const ruleSet = yield* app.shared(
			"SES_INBOXES",
			AWS.SES.ReceiptRuleSet("SES_INBOXES", {
				ruleSetName: `${app.stack}-${stage}-inboxes`.toLowerCase(),
			}),
		);
		yield* app.shared(
			"SES_INBOXES_ACTIVE",
			AWS.SES.ActiveReceiptRuleSet("SES_INBOXES_ACTIVE", { ruleSetName: ruleSet.ruleSetName }),
		);
		// SES checks it may invoke the Function when the rule is made, so the rule names it through this.
		const invoke = yield* app.own("InboxInvoke", (id) =>
			AWS.Lambda.Permission(id, {
				action: "lambda:InvokeFunction",
				functionName: targets.functionArn as unknown as string,
				principal: "ses.amazonaws.com",
				sourceAccount: accountId,
			}),
		);

		for (const inbox of app.inboxes) {
			// SES receives only for a verified domain: the same identity a Mailer of it has.
			yield* app.shared(
				mailerBinding(inbox.domain),
				AWS.SES.EmailIdentity(mailerBinding(inbox.domain), { emailIdentity: inbox.domain }),
			);
			const bucket = targets.buckets.get(bucketBinding(inbox.bucket))!;
			yield* app.shared(
				`${bucketBinding(inbox.bucket)}_SES`,
				bucket.bind("SesInbox", {
					policyStatements: [
						{
							Effect: "Allow",
							Principal: { Service: "ses.amazonaws.com" },
							Action: ["s3:PutObject"],
							Resource: Output.interpolate`${bucket.bucketArn}/${INCOMING}*` as unknown as string,
							Condition: { StringEquals: { "aws:SourceAccount": accountId } },
						},
					],
				}),
			);
			yield* app.own(`Inbox-${inbox.name}`, (id) =>
				AWS.SES.ReceiptRule(id, {
					ruleSetName: ruleSet.ruleSetName,
					recipients: [...inbox.addresses],
					scanEnabled: true,
					actions: [
						{ S3Action: { BucketName: bucket.bucketName, ObjectKeyPrefix: INCOMING } },
						{ LambdaAction: { FunctionArn: invoke.functionName, InvocationType: "Event" } },
					],
				}),
			);
		}
	});
