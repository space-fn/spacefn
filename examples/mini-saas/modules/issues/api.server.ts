import { Api } from "spacefn";

import * as Issues from "./issues.ts";

export default Api.handle({
	ListProjects: ({ workspace }, { user }) => Issues.projects(user, workspace),
	CreateProject: (input, { user }) => Issues.createProject(user, input),
	SearchIssues: (input, { user }) => Issues.search(user, input),
	IssueCounts: ({ workspace }, { user }) => Issues.counts(user, workspace),
	ListBoard: ({ workspace }, { user }) => Issues.board(user, workspace),
	FindIssue: ({ workspace, ref }, { user }) => Issues.find(user, workspace, ref),
	CreateIssue: (input, { user }) => Issues.create(user, input),
	UpdateIssue: (input, { user }) => Issues.update(user, input),
	ListComments: ({ workspace, ref }, { user }) => Issues.comments(user, workspace, ref),
	AddComment: (input, { user }) => Issues.comment(user, input),
});
