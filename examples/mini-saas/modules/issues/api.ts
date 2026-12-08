// Projects, issues and comments, as the pages see them. The browser imports this file
// too, so it only declares them: api.server.ts beside it implements them.
import { Schema } from "effect";
import { Channel, Command, Conflict, Forbidden, NotFound, Query } from "spacefn/ui";

export const StatusName = Schema.Literals(["todo", "doing", "done"]);
export type StatusName = typeof StatusName.Type;
export const PriorityLevel = Schema.Literals([0, 1, 2, 3]);

/** A project's key, the start of its issues' names: `APP` in `APP-12`. */
export const ProjectKey = Schema.String.pipe(
	Schema.check(Schema.isPattern(/^[A-Z][A-Z0-9]{1,7}$/, { message: "2 to 8 capitals or digits" })),
);

/** A date as `YYYY-MM-DD`. */
export const Day = Schema.String.pipe(
	Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "A date, YYYY-MM-DD" })),
);

export const ProjectView = Schema.Struct({
	key: Schema.String,
	name: Schema.String,
	open: Schema.Number,
});

export const IssueRow = Schema.Struct({
	ref: Schema.String,
	title: Schema.String,
	status: StatusName,
	priority: PriorityLevel,
	assignee: Schema.NullOr(Schema.String),
	dueOn: Schema.NullOr(Schema.String),
});
export type IssueRow = typeof IssueRow.Type;

export const CommentView = Schema.Struct({
	id: Schema.Number,
	author: Schema.String,
	body: Schema.String,
	at: Schema.Number,
});

export const AttachmentView = Schema.Struct({
	id: Schema.Number,
	name: Schema.String,
	size: Schema.Number,
	href: Schema.String,
});

export const IssueDetail = Schema.Struct({
	...IssueRow.fields,
	body: Schema.String,
	assigneeId: Schema.NullOr(Schema.Number),
	attachments: Schema.Array(AttachmentView),
});
export type IssueDetail = typeof IssueDetail.Type;

const Workspace = { workspace: Schema.String };

export const ListProjects = Query.make("ListProjects", {
	payload: Workspace,
	success: Schema.Array(ProjectView),
	errors: [NotFound],
	access: "authenticated",
	staleTime: "30 seconds",
});

/** A free workspace has FREE_PROJECTS projects at most: past that it's Forbidden. */
export const CreateProject = Command.make("CreateProject", {
	payload: { ...Workspace, key: ProjectKey, name: Schema.NonEmptyString },
	errors: [NotFound, Forbidden, Conflict],
	access: "authenticated",
	invalidates: ({ workspace }) => [ListProjects.entry({ workspace })],
});

/** One page of a workspace's issues, newest first, narrowed by project, status and text. */
export const SearchIssues = Query.make("SearchIssues", {
	payload: {
		...Workspace,
		project: Schema.optional(Schema.String),
		status: Schema.optional(StatusName),
		q: Schema.optional(Schema.String),
		page: Schema.Number,
	},
	success: Schema.Struct({
		issues: Schema.Array(IssueRow),
		total: Schema.Number,
		pageSize: Schema.Number,
	}),
	errors: [NotFound],
	access: "authenticated",
	refreshOn: ["IssueChanged"],
});

/** How many issues are in each status, cached a few minutes. */
export const IssueCounts = Query.make("IssueCounts", {
	payload: Workspace,
	success: Schema.Struct({ todo: Schema.Number, doing: Schema.Number, done: Schema.Number }),
	errors: [NotFound],
	access: "authenticated",
	staleTime: "1 minute",
});

/** The board: every open issue by status. Only where the Board Feature is on, else Forbidden. */
export const ListBoard = Query.make("ListBoard", {
	payload: Workspace,
	success: Schema.Array(IssueRow),
	errors: [NotFound, Forbidden],
	access: "authenticated",
	refreshOn: ["IssueChanged"],
});

/** The issue `ref`, such as `APP-12`, in the workspace. */
export const FindIssue = Query.make("FindIssue", {
	payload: { ...Workspace, ref: Schema.String },
	success: IssueDetail,
	errors: [NotFound],
	access: "authenticated",
	refreshOn: ["IssueChanged"],
});

export const CreateIssue = Command.make("CreateIssue", {
	payload: {
		...Workspace,
		project: Schema.String,
		title: Schema.NonEmptyString,
		body: Schema.String,
		priority: PriorityLevel,
		dueOn: Schema.NullOr(Day),
	},
	success: Schema.Struct({ ref: Schema.String }),
	errors: [NotFound],
	access: "authenticated",
	invalidates: ({ workspace }) => [
		ListProjects.entry({ workspace }),
		IssueCounts.entry({ workspace }),
	],
});

/** Changes what's given of an issue. Assigning it mails the assignee. */
export const UpdateIssue = Command.make("UpdateIssue", {
	payload: {
		...Workspace,
		ref: Schema.String,
		status: Schema.optional(StatusName),
		priority: Schema.optional(PriorityLevel),
		assigneeId: Schema.optional(Schema.NullOr(Schema.Number)),
		dueOn: Schema.optional(Schema.NullOr(Day)),
	},
	errors: [NotFound],
	access: "authenticated",
	invalidates: ({ workspace }) => [
		ListProjects.entry({ workspace }),
		IssueCounts.entry({ workspace }),
	],
});

export const ListComments = Query.make("ListComments", {
	payload: { ...Workspace, ref: Schema.String },
	success: Schema.Array(CommentView),
	errors: [NotFound],
	access: "authenticated",
	refreshOn: ["CommentAdded"],
});

export const AddComment = Command.make("AddComment", {
	payload: { ...Workspace, ref: Schema.String, body: Schema.NonEmptyString },
	errors: [NotFound],
	access: "authenticated",
});

/**
 * Who has an issue open right now, as the issue page's "2 here" shows it. Each
 * member is only an id, so a signed-in user who guesses an issue's path learns
 * no more than how many look at it; FindIssue still guards the issue itself.
 */
export const IssueViewers = Channel.presence("issues/:workspace/:ref", {
	access: "authenticated",
	member: (user) => ({ id: user.id }),
});
