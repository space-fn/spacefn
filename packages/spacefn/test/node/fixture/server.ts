import { serve } from "../../../src/node/index.ts";
import app from "./app.ts";

await serve(app, { client: new URL("client", import.meta.url).pathname });
