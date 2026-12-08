# Storage: one URL form through the App, Attachments as JSON columns

Apps get Signed URLs, Direct uploads, streaming, Attachments and image Variants. Every link to an object points at the App's own blob route, and an Attachment is a column on its Model, not a row in a shared table.

- **Every Signed URL is the App's route,** `/_space/blob/:bucket/*?sig=…`, signed with `APP_KEY`. On Cloudflare, Node and Bun the route streams the object. On AWS it answers with a 302 to a short-lived S3 presigned GET, because a Lambda response can't exceed 6 MB. Links look the same on every Platform, and Variants and checks have one place to run.
- **Direct uploads are a presigned PUT, opted into per Bucket.** `Bucket.make(name, { directUploads: true })` adds the S3 credentials (a scoped token Alchemy mints for R2) and a CORS rule for the Apps' origins. Without it, `presignUpload` is a type error. Content-Type and Content-Length are signed into the URL, which is how the size limit holds. R2 has no POST form policy, so there's no form-upload variant. Node's disk driver uses an app-signed PUT route.
- **An Attachment is a JSON column,** `{ key, filename, size, contentType }`, typed and checked for Drift. Several files are a `hasMany` Model. The framework writes the keys (`<model>/<field>/<random id>/<filename>`), so Apps can't make guessable or colliding ones.
- **The bytes are checked, not the browser's claim.** A field declares `types` and `maxBytes`. `Attachment.store`, and `Attachment.fromUpload` after a Direct upload, check both and sniff image magic bytes.
- **Orphaned objects are allowed.** Replacing an Attachment, or force-deleting its row, deletes the old object after commit. A failed delete logs a warning instead of failing, because the row is already right. A soft delete keeps the object. There's no sweeper in v1.
- **Variants are made lazily.** A Variant is made on its first request through the blob route and kept at `variants/<name>/<key>`. Only the names a field declares exist, so a URL can't ask for arbitrary sizes. Cloudflare uses the Images binding, and other Platforms use `sharp`, an optional peer dependency. If the local Images binding can't make a Variant in `space dev`, dev serves the original and warns.
- **Public Attachments** (`visibility: "public"`) get stable, unsigned, long-cached URLs. On AWS the cached 302 is the weak spot, and a CDN in front of S3 is out of scope.

## Considered options

- The store's own presigned GET as the Signed URL: rejected. URLs would differ by Platform, and Variants would have nowhere to be made.
- An `attachments` table, as in Rails Active Storage: rejected. It loses the column's type check and adds a join for every read.
- Making Variants eagerly in a Job when the file is stored: rejected. It needs a queue for every image field and wastes work on Variants nobody asks for.
- A streaming mode for multipart: dropped, since Direct uploads cover large files.
