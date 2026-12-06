import { Event, Model } from "spacefn";

import { User } from "#modules/users/models.ts";
import { Workspace } from "#modules/workspaces/models.ts";

import { Comment, Issue } from "./models.ts";

/** An issue was opened or changed. The issue lists and the board refresh on it. */
export class IssueChanged extends Event.Class<IssueChanged>("IssueChanged")({
	workspace: Model.ref(Workspace),
	issue: Model.ref(Issue),
}) {}

/** Someone was given an issue: NotifyAssignee mails them. */
export class IssueAssigned extends Event.Class<IssueAssigned>("IssueAssigned")({
	issue: Model.ref(Issue),
	assignee: Model.ref(User),
}) {}

/** A comment was added. The issue's comments refresh on it. */
export class CommentAdded extends Event.Class<CommentAdded>("CommentAdded")({
	comment: Model.ref(Comment),
}) {}
