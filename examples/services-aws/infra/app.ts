// One App on AWS Lambda, behind its Function URL. `space deploy` builds it with Vite, then
// creates the Function, its S3 buckets, the DynamoDB table behind Kv and the schedule's rule.
import { App } from "spacefn";
import { Aws } from "spacefn/aws";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";
import { Uploads } from "./storage.ts";

// The Function's role may reach the uploads bucket because the App lists it.
export const Api = App.make("api", { uses: [Main, Uploads] });

export default Stack.make("services-aws", { platform: Aws, apps: [Api] });
