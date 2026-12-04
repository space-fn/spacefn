// An S3 bucket on AWS, R2 on Cloudflare, a directory on Node.
import { Bucket } from "spacefn";

export const Uploads = Bucket.make("uploads");
