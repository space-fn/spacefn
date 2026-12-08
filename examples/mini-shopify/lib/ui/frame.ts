// The dashboard's frame around each Page: Ui.Shell.view with every shop in the sidebar and
// the ⌘K palette, who is signed in, and the account menu that signs out.
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { type H, Ui } from "spacefn/ui/kit";

import type { Shop } from "#modules/shops/api.ts";
import { AppRoute } from "#space/ui/routes.ts";

type User = { readonly name: string; readonly email: string } | null;

export interface FrameOptions<M> extends Omit<
	Ui.ShellOptions<M>,
	"app" | "nav" | "user" | "account" | "onAccount"
> {
	readonly shops: AsyncResult.AsyncResult<ReadonlyArray<Shop>, unknown>;
	readonly user: AsyncResult.AsyncResult<User, unknown>;
	readonly onSignOut: M;
}

export const shopHref = (slug: string) => AppRoute.SShop.href({ params: { shop: slug } });

/** The dashboard's frame: chain the Page's content on it. */
export const frame = <M>(h: H<M>, { shops, user, onSignOut, ...o }: FrameOptions<M>) => {
	const all = Option.getOrElse(AsyncResult.value(shops), (): ReadonlyArray<Shop> => []);
	const signedIn = Option.getOrElse(AsyncResult.value(user), (): User => null);
	return Ui.Shell.view(h, {
		...o,
		app: "Mini Shopify",
		nav: [
			{ label: "All shops", href: AppRoute.Index.href(), icon: "store" },
			...all.map((shop) => ({
				label: shop.name,
				href: shopHref(shop.slug),
				icon: "shopping-bag" as const,
				group: "Shops",
				keywords: [shop.slug],
			})),
			...(signedIn
				? []
				: [
						{ label: "Sign in", href: "/login", icon: "log-in" as const, group: "Account" },
						{
							label: "Create an account",
							href: "/register",
							icon: "user-plus" as const,
							group: "Account",
						},
					]),
		],
		user: signedIn ?? undefined,
		account: [{ value: "sign-out", label: "Sign out", icon: "log-out" }],
		onAccount: () => onSignOut,
	});
};
