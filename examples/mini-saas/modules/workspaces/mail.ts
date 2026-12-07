import { Schema } from "effect";
import { Mailable } from "spacefn";

/** An invite to join a workspace, with the link that accepts it. */
export class InviteMail extends Mailable.Class<InviteMail>("InviteMail")(
	{ to: Schema.String, workspace: Schema.String, link: Schema.String },
	{
		subject: (mail) => `You're invited to ${mail.workspace}`,
		view: (h, mail) =>
			h.div([
				h.p(`You're invited to join ${mail.workspace} on Mini SaaS.`),
				h.p(["Accept by opening ", h.a.attr("href", mail.link).children("this link"), "."]),
				h.p("It works for a week."),
			]),
		text: (mail) =>
			`You're invited to join ${mail.workspace} on Mini SaaS.\n\nAccept: ${mail.link}\n\nIt works for a week.`,
	},
) {}

/** What the billing stub sends instead of a charge. */
export class ReceiptMail extends Mailable.Class<ReceiptMail>("ReceiptMail")(
	{ to: Schema.String, workspace: Schema.String, plan: Schema.String },
	{
		subject: (mail) => `${mail.workspace} is on the ${mail.plan} plan`,
		view: (h, mail) =>
			h.div([
				h.p(`${mail.workspace} is now on the ${mail.plan} plan.`),
				h.p("This is a demo: nothing was charged."),
			]),
		text: (mail) =>
			`${mail.workspace} is now on the ${mail.plan} plan.\n\nThis is a demo: nothing was charged.`,
	},
) {}
