// Browser exceptions, which each App forwards from its Pages with its token.
import { Endpoint } from "spacefn";
import { receiveClient } from "spacefn/observe/runtime";

export default Endpoint.post({ access: "anyone" }).handle(() => receiveClient);
