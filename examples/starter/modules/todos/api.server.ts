// What the page's Queries and Commands run on the server. The browser calls them over RPC.
import { Api } from "spacefn";

import * as Todos from "./todos.ts";

export default Api.handle({
	Greeting: () => Todos.greeting,
	ListTodos: () => Todos.list,
	AddTodo: Todos.add,
	ToggleTodo: Todos.toggle,
});
