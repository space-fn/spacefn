// What the users' Queries and Commands run on the server. The browser calls them over RPC.
import { Api } from "spacefn";

import * as Users from "./users.ts";

export default Api.handle({
	CurrentUser: () => Users.current,
	SignIn: Users.signIn,
	SignUp: { handle: Users.signUp, precheck: Users.checkSignUp },
	SignOut: () => Users.signOut,
	ForgotPassword: Users.forgotPassword,
	ResetPassword: Users.resetPassword,
});
