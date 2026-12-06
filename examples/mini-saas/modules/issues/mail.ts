import { Schema } from "effect";
import { Mailable } from "spacefn";

/** Tells a user they were given an issue. */
export class AssignedMail extends Mailable.Class<AssignedMail>("AssignedMail")(
	{ to: Schema.String, ref: Schema.String, title: Schema.String, link: Schema.String },
	{
		subject: (mail) => `${mail.ref}: ${mail.title}`,
		view: (h, mail) =>
			h.div([
				h.p(["You were given ", h.a.attr("href", mail.link).children(mail.ref), "."]),
				h.p(mail.title),
			]),
		text: (mail) => `You were given ${mail.ref}: ${mail.title}\n\n${mail.link}`,
	},
) {}

/** The morning list of a user's open issues. */
export class DigestMail extends Mailable.Class<DigestMail>("DigestMail")(
	{ to: Schema.String, lines: Schema.Array(Schema.String) },
	{
		subject: (mail) => `${mail.lines.length} open issues are yours`,
		view: (h, mail) => h.ul(mail.lines.map((line) => h.li(line))),
		text: (mail) => mail.lines.join("\n"),
	},
) {}
