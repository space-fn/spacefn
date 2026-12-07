// The env variables the app reads. infra/app.ts gives an App only the ones its `uses` lists.
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello from spacefn" });
