// What the account's Queries and Commands run on the server.
import { Api } from "spacefn";

import * as Account from "./account.ts";

export default Api.handle({
	TwoFactorStatus: () => Account.status,
	StartTwoFactor: () => Account.start,
	ConfirmTwoFactor: Account.confirm,
	DisableTwoFactor: Account.disable,
	SignInTwoFactor: Account.signInTwoFactor,
	ListTokens: () => Account.tokens,
	CreateToken: Account.createToken,
	RevokeToken: Account.revokeToken,
});
