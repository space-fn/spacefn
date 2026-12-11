// OTLP/HTTP JSON logs from the Apps that use Observe.
import { Endpoint } from "spacefn";
import { decodeLogs, receive } from "spacefn/internal/observe";

export default Endpoint.post({ access: "anyone" }).handle(() =>
	receive(decodeLogs, (logs) => ({ logs })),
);
