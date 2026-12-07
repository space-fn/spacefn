import { Env } from "spacefn";

export const Greeting = Env.string("GREETING");
export const ApiKey = Env.secret("API_KEY");
