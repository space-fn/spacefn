import { Effect, Schema } from "effect";
import { Cache } from "spacefn";

import { Uploads } from "#infra/storage.ts";

import { Note } from "./models.ts";

const NoteJson = Schema.Struct({ id: Schema.Number, title: Schema.String, pinned: Schema.Boolean });

/** The note list, cached on Kv (DynamoDB on AWS) until a note is added. */
const NoteList = Cache.make("notes", { value: Schema.Array(NoteJson), ttl: "10 minutes" });

export const list = NoteList.remember(
	Note.query()
		.orderBy(Note.id.asc())
		.get()
		.pipe(Effect.map((notes) => notes.map(({ id, title, pinned }) => ({ id, title, pinned })))),
);

export const add = ({ title }: { readonly title: string }) =>
	Effect.gen(function* () {
		const note = yield* Note.create({ title, pinned: false });
		yield* NoteList.forget();
		return note;
	});

/** A note's attachment, in the uploads bucket (S3 on AWS). */
export const attach = (id: number, text: string) =>
	Uploads.put(`notes/${id}.txt`, text, { contentType: "text/plain" });

export const attachment = (id: number) =>
	Effect.map(Uploads.get(`notes/${id}.txt`), (object) =>
		object._tag === "Some" ? new TextDecoder().decode(object.value.body) : undefined,
	);

/** What the schedule runs: EventBridge invokes the Function each morning. */
export const morning = Effect.gen(function* () {
	const notes = yield* list;
	yield* Effect.log(`${notes.length} notes`);
});
