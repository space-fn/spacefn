import { Effect, Option, Schema } from "effect";
import { Job, Mail, Model, SignedToken } from "spacefn";

import { AppUrl } from "#config/auth.ts";
import { Emails } from "#config/queue.ts";
import { User } from "#modules/users/models.ts";

import { InviteMail, ReceiptMail } from "./mail.ts";
import { Invite, Member, Plan, Workspace } from "./models.ts";

/** The token in an invite link. */
export const InviteLink = SignedToken.make("invite", { subject: Schema.String, ttl: "7 days" });

/** An invite link's subject: the invite and the email it went to. */
export const inviteSubject = (invite: Invite) => `${invite.id}.${invite.email}`;

const mail = {
	queue: Emails,
	tries: 5,
	backoff: ["10 seconds", "1 minute", "10 minutes"],
} as const;

/** Mails the invite's link. */
export class SendInvite extends Job.Class<SendInvite>("SendInvite")(
	{ invite: Model.ref(Invite) },
	mail,
	({ invite }) =>
		Effect.gen(function* () {
			if (invite.acceptedAt !== null) return;
			const workspace = yield* Workspace.findOrFail(invite.workspaceId);
			const token = yield* InviteLink.issue(inviteSubject(invite));
			yield* Mail.send(
				new InviteMail({
					workspace: workspace.name,
					link: `${yield* AppUrl}/invite/${token}`,
				}),
				// A retry after a send that got through doesn't mail it twice.
				{ to: invite.email, idempotencyKey: `invite/${invite.id}` },
			);
		}),
) {}

/** Mails the owner the billing stub's receipt. It listens to PlanChanged, so it takes its fields. */
export class SendReceipt extends Job.Class<SendReceipt>("SendReceipt")(
	{ workspace: Model.ref(Workspace), plan: Plan },
	mail,
	({ workspace, plan }, run) =>
		Effect.gen(function* () {
			const owner = yield* Member.query()
				.where(Member.workspaceId.eq(workspace.id), Member.role.eq("owner"))
				.first();
			if (Option.isNone(owner)) return;
			const user = yield* User.findOrFail(owner.value.userId);
			yield* Mail.send(new ReceiptMail({ workspace: workspace.name, plan }), {
				to: user.email,
				idempotencyKey: `receipt/${workspace.id}/${plan}/${run.id}`,
			});
		}),
) {}
