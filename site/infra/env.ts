// The env variables the site reads. infra/app.ts gives an App only the ones its `uses` lists.
import { Env } from "spacefn";

/** Where the site is served, without a trailing slash: its canonical URLs and sitemap use it. */
export const SiteUrl = Env.string("SITE_URL", { default: "https://spacefn.dev" });
