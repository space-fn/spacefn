import { fileURLToPath } from "node:url";

/** A document's file path from its URI, drive letters included; other schemes (`untitled:`) stay as they are. */
export const pathOf = (uri: string): string =>
	uri.startsWith("file://") ? fileURLToPath(uri) : uri;
