// The web App's frame around each Page: Ui.Shell.view with the user's workspaces in the
// sidebar and the ⌘K palette, the open workspace's own pages, and the account menu.
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { type H, Ui } from "spacefn/ui/kit";

import type { WorkspaceView } from "#modules/workspaces/api.ts";

type User = { readonly name: string; readonly email: string } | null;

export interface FrameOptions<M> extends Omit<
	Ui.ShellOptions<M>,
	"app" | "nav" | "user" | "account" | "onAccount"
> {
	readonly workspaces: AsyncResult.AsyncResult<ReadonlyArray<WorkspaceView>, unknown>;
	readonly user: AsyncResult.AsyncResult<User, unknown>;
	/** The workspace the Page is in, for its own links. */
	readonly workspace?: string;
	readonly onSignOut: M;
}

export const workspaceHref = (slug: string) => `/w/${slug}`;
export const issueHref = (slug: string, ref: string) => `/w/${slug}/issues/${ref}`;

/** The web App's frame: chain the Page's content on it. */
export const frame = <M>(
	h: H<M>,
	{ workspaces, user, workspace, onSignOut, ...o }: FrameOptions<M>,
) => {
	const all = Option.getOrElse(
		AsyncResult.value(workspaces),
		(): ReadonlyArray<WorkspaceView> => [],
	);
	const signedIn = Option.getOrElse(AsyncResult.value(user), (): User => null);
	return Ui.Shell.view(h, {
		...o,
		app: "Mini SaaS",
		nav: [
			{ label: "Workspaces", href: "/", icon: "layout-dashboard" },
			...(workspace
				? [
						{ label: "Issues", href: workspaceHref(workspace), icon: "kanban" as const },
						{ label: "Settings", href: `/w/${workspace}/settings`, icon: "settings" as const },
					]
				: []),
			...all.map((each) => ({
				label: each.name,
				href: workspaceHref(each.slug),
				icon: "folder" as const,
				group: "Workspaces",
				keywords: [each.slug],
			})),
			{
				label: "Account and security",
				href: "/account",
				icon: "key-round" as const,
				group: "Account",
			},
			// Each in its own language, so it reads right from either.
			{ label: "English", href: "/lang/en", icon: "languages" as const, group: "Language" },
			{ label: "Français", href: "/lang/fr", icon: "languages" as const, group: "Language" },
		],
		user: signedIn ?? undefined,
		account: [{ value: "sign-out", label: "Sign out", icon: "log-out" }],
		onAccount: () => onSignOut,
	});
};
