// What the workspaces' Queries and Commands run on the server. The browser calls them over RPC.
import { Api } from "spacefn";

import * as Workspaces from "./workspaces.ts";

export default Api.handle({
	ListWorkspaces: (_, { user }) => Workspaces.list(user),
	FindWorkspace: ({ workspace }, { user }) => Workspaces.find(user, workspace),
	CreateWorkspace: (input, { user }) => Workspaces.create(user, input),
	ListMembers: ({ workspace }, { user }) => Workspaces.members(user, workspace),
	InviteMember: (input, { user }) => Workspaces.invite(user, input),
	AcceptInvite: ({ token }, { user }) => Workspaces.accept(user, token),
	RemoveMember: (input, { user }) => Workspaces.remove(user, input),
	ChangePlan: (input, { user }) => Workspaces.changePlan(user, input),
});
