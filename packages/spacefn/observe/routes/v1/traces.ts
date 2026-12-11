// OTLP/HTTP JSON traces from the Apps that use Observe.
import { Endpoint } from "spacefn";
import { decodeTraces, receive } from "spacefn/internal/observe";

export default Endpoint.post({ access: "anyone" }).handle(() =>
	receive(decodeTraces, (spans) => ({ spans })),
);
