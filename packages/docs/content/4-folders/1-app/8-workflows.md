---
title: workflows/
icon: git-branch
---

# app/workflows/

A [Workflow](https://developers.cloudflare.com/workflows/) is a job of several steps that can take days. Cloudflare saves each finished step, so a restart picks up where it stopped, and a step that fails is retried on its own. Use one for something like onboarding: a welcome email now, tips a day later. This folder is for your own, and it works on Cloudflare only.

For work of one step, such as marking a todo done or sending one email, use a [Job](../../6-guides/7-jobs.md) instead: it runs on every Platform.

Each file's default export is a `WorkflowEntrypoint` class, named after the file:

```txt
app/workflows/
└── onboarding.ts      class Onboarding, binding WF_ONBOARDING
```

spacefn exports each class from the Worker, and the Cloudflare Platform creates the Workflow and binds it.

- Only files directly in the folder count. Their names are lowercase letters, digits and `-`, starting with a letter; anything else is `NAME_INVALID`.
- On Node or AWS, a file here stops `space gen` with `PLATFORM_UNSUPPORTED`.
- Their types come from Cloudflare: add `@cloudflare/workers-types` to the app's dev dependencies, and to `types` in `configs/tsconfig.json`.

## A Workflow

```ts [app/workflows/onboarding.ts]
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

interface Params {
	readonly email: string;
}

/** Welcomes a new user, then sends tips a day later. Each step is retried, and done only once. */
export default class Onboarding extends WorkflowEntrypoint<unknown, Params> {
	override async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
		await step.do("send the welcome email", async () => {
			console.log(`welcome ${event.payload.email}`);
		});
		// Nothing runs while it waits, even for days.
		await step.sleep("wait a day", "1 day");
		await step.do("send the tips email", async () => {
			console.log(`tips for ${event.payload.email}`);
		});
	}
}
```

A Workflow runs outside spacefn's request handling, so it doesn't get the entry's services, such as `Mail`. Keep each step's work in `modules/`, and give it what it needs with a runtime of its own, as a [Durable Object](7-durable-objects.md) does.

## Starting one

Start one from your code through its binding, which `CloudflareEnv` gives:

```ts [modules/accounts/onboarding.ts]
import { Effect } from "effect";
import { CloudflareEnv } from "spacefn/cloudflare/runtime";

/** Starts the onboarding Workflow of app/workflows/onboarding.ts for a new user. */
export const startOnboarding = (email: string) =>
	Effect.gen(function* () {
		const env = yield* CloudflareEnv;
		const onboarding = env.WF_ONBOARDING as Workflow<{ email: string }>;
		yield* Effect.promise(() => onboarding.create({ params: { email } }));
	});
```

The sign-up Command then runs `startOnboarding(email)` once the user is created. Read more in [Cloudflare](../../5-deployment/1-cloudflare.md).
