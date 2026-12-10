import { html } from "../../html.ts";
import * as Ui from "../html.ts";
import { type Section, specimen } from "./frame.ts";

const HOUR = 3_600_000;

const shell: Section = {
	id: "shell",
	title: "App shell",
	description: "The frame of an app: a sidebar that folds, a rail, and the scheme toggle.",
	specimens: [
		specimen(
			"Sidebar",
			["sidebar", "sidebarLink", "sidebarTrigger", "rail", "themeToggle"],
			html`<div class="sc-shell">
				${Ui.rail({
					items: [
						{ href: "#", label: "Home", icon: "house", current: true },
						{ href: "#", label: "Orders", icon: "package" },
					],
					footer: Ui.avatar({ fallback: "AL", size: "sm" }),
				})}
				${Ui.sidebar(
					{ id: "sidebar", label: "Shop" },
					html`${Ui.sidebarHeader({}, html`<strong>Shop</strong>`)}
					${Ui.sidebarContent(
						{},
						Ui.sidebarGroup(
							{ label: "Store" },
							Ui.sidebarMenu(
								{},
								html`${Ui.sidebarLink({ href: "#", label: "Orders", icon: "package", current: true, badge: "3" })}
								${Ui.sidebarLink({ href: "#", label: "Products", icon: "shirt" })}
								${Ui.sidebarLink({ href: "#", label: "Customers", icon: "users" })}`,
							),
						),
					)}`,
				)}
				<div class="ui-stack" style="padding: 1rem">
					<div class="ui-row">
						${Ui.sidebarTrigger({ sidebar: "sidebar" })} ${Ui.themeToggle({})}
					</div>
				</div>
			</div>`,
			true,
		),
	],
};

const sortable = (): Section => {
	const add = (title: string) =>
		Ui.button(
			{ variant: "ghost", size: "icon", "aria-label": `Add a card to ${title}` },
			Ui.icon("plus"),
		);
	const card = (id: string, title: string, tag: string) => ({
		id,
		label: title,
		content: html`<div style="display: grid; gap: 0.375rem; justify-items: start">
			${title} ${Ui.badge({ variant: "secondary" }, tag)}
		</div>`,
	});
	return {
		id: "sortable",
		title: "Sortable",
		description: "Reordered by drag or by keyboard: lists, and cards across columns.",
		specimens: [
			specimen(
				"With handles",
				["sortableList"],
				Ui.sortableList({
					label: "Priorities",
					handle: true,
					items: [
						{ id: "billing", content: "Fix the billing export" },
						{ id: "search", content: "Speed up search" },
						{ id: "onboarding", content: "Rewrite onboarding emails" },
					],
				}),
			),
			specimen(
				"Whole rows",
				["sortableList"],
				Ui.sortableList({
					label: "Checkout steps",
					items: [
						{ id: "cart", content: "Cart" },
						{ id: "shipping", content: "Shipping" },
						{ id: "payment", content: "Payment" },
					],
				}),
			),
			specimen(
				"Kanban",
				["kanban"],
				Ui.kanban({
					label: "Tasks",
					columns: [
						{
							id: "todo",
							title: "To do",
							add: add("To do"),
							cards: [
								card("t1", "Draft the launch post", "Docs"),
								card("t2", "Audit the API keys", "Security"),
							],
						},
						{
							id: "doing",
							title: "In progress",
							add: add("In progress"),
							cards: [card("t3", "Dark mode charts", "Design")],
						},
						{ id: "done", title: "Done", cards: [] },
					],
				}),
				true,
			),
		],
	};
};

const chat = (now: number): Section => {
	const ada = { fallback: "AL", alt: "Ada Lovelace" };
	return {
		id: "chat",
		title: "Chat",
		description:
			"A conversation that scrolls from the bottom, loads older messages, and a composer.",
		specimens: [
			specimen(
				"Conversation",
				["messageScroller", "message", "bubbleGroup", "bubble", "marker", "composer"],
				html`${Ui.messageScroller(
						{ label: "Chat with Ada", older: true, id: "chat-log", style: "block-size: 22rem" },
						html`${Ui.marker({}, "Yesterday")}
						${Ui.message({
							author: "Ada Lovelace",
							avatar: ada,
							at: now - 26 * HOUR,
							now,
							body: Ui.bubbleGroup(
								{ label: "Ada Lovelace" },
								html`${Ui.bubble({}, "Did the engine run the Bernoulli numbers?")}
								${Ui.bubble({}, "I left notes on the third table.")}`,
							),
							actions: Ui.button(
								{ variant: "ghost", size: "icon", "aria-label": "More" },
								Ui.icon("ellipsis"),
							),
						})}
						${Ui.marker({}, "Today")}
						${Ui.message({
							author: "You",
							avatar: { fallback: "ME" },
							at: now - 2 * HOUR,
							now,
							side: "own",
							body: Ui.bubbleGroup(
								{ side: "own", label: "You" },
								html`${Ui.bubble({}, "It did, on the second try.")}
								${Ui.bubble({}, "Your notes were right about the loop.")}`,
							),
						})}
						${Ui.marker({ variant: "note", icon: "clock" }, "Grace Hopper joined")}
						${Ui.message({
							author: "Ada Lovelace",
							avatar: ada,
							at: now - 10 * 60_000,
							now,
							body: Ui.bubbleGroup(
								{ label: "Ada Lovelace" },
								html`${Ui.bubble({ tone: "warning" }, "The fourth table still has a carry error.")}
								${Ui.bubble({}, "Can you look before Friday?")}`,
							),
						})}`,
					)}
					<div class="ui-row">
						${Ui.button(
							{ variant: "outline", size: "sm", "data-showcase-incoming": "chat-log" },
							"Receive a message",
						)}
					</div>
					${Ui.composer({
						attach: Ui.button(
							{ variant: "ghost", size: "icon", type: "button", "aria-label": "Attach a file" },
							Ui.icon("plus"),
						),
						"data-showcase-chat": "chat-log",
					})}`,
				true,
			),
		],
	};
};

const github = Ui.button({ variant: "outline" }, "Continue with GitHub");

const auth: Section = {
	id: "auth",
	title: "Sign in and sign up",
	description: "Whole forms for getting in, with providers and a footer link.",
	specimens: [
		specimen(
			"Login",
			["login"],
			Ui.login({
				id: "login",
				description: "Welcome back to Acme.",
				forgotHref: "#",
				providers: github,
				footer: html`No account? <a href="#">Sign up</a>`,
			}),
		),
		specimen(
			"Signup",
			["signup"],
			Ui.signup({
				id: "signup",
				confirm: true,
				providers: github,
				terms: html`I agree to the <a href="#">terms</a>`,
				footer: html`Have an account? <a href="#">Sign in</a>`,
			}),
		),
	],
};

const errors: Section = {
	id: "errors",
	title: "Error pages",
	description: "What people see when a page is missing or something broke.",
	specimens: [
		specimen(
			"Not found",
			["errorPage"],
			Ui.errorPage({
				status: 404,
				actions: html`${Ui.buttonLink({ href: "#" }, "Go home")}
				${Ui.buttonLink({ href: "#", variant: "outline" }, "Contact support")}`,
			}),
		),
		specimen(
			"Server error",
			["errorPage"],
			Ui.errorPage({ status: 500, actions: Ui.button({ variant: "outline" }, "Try again") }),
		),
	],
};

export const blockSections = (now: number) => [shell, sortable(), chat(now), auth, errors] as const;
