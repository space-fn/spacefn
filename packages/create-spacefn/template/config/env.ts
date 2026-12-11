// The env variables the app reads: .env locally, the environment when deployed.
import { Env } from "spacefn";

export const Greeting = Env.string("GREETING", { default: "Hello from spacefn" });
