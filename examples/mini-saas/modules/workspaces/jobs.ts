import { Effect, Option } from "effect";
import { Job, Mail, Model, SignedToken } from "spacefn";

import { AppUrl, AuthSecret } from "#infra/auth.ts";
import { Emails } from "#infra/queue.ts";
import { User } from "#modules/users/models.ts";

import { InviteMail, ReceiptMail } from "./mail.ts";
import { Invite, Member, Plan, Workspace } from "./models.ts";

/** What invite links are signed for. */
export const INVITE = "invite";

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
			const token = yield* SignedToken.sign(
				{ purpose: INVITE, subject: inviteSubject(invite) },
				yield* AuthSecret,
				"7 days",
			);
			yield* Mail.send(
				new InviteMail({
					to: invite.email,
					workspace: workspace.name,
					link: `${yield* AppUrl}/invite/${token}`,
				}),
				// A retry after a send that got through doesn't mail it twice.
				{ idempotencyKey: `invite/${invite.id}` },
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
			yield* Mail.send(new ReceiptMail({ to: user.email, workspace: workspace.name, plan }), {
				idempotencyKey: `receipt/${workspace.id}/${plan}/${run.id}`,
			});
		}),
) {}
