---
title: OAuth accounts
description: "OAuth apps and account connections: register an app, link an account, reconnect, unlink, token refresh and the oauth_command tool. Read to connect an account through OAuth or to run commands as a linked account."
order: 14
---

# OAuth accounts

An account connection lets agents act as one account at an OAuth 2.0 provider. It is an [integration](integrations.md) of the `oauth` kind with the **OAuth account** auth mode: it has one owner scope, native reach and separate command grants, like GitHub and Notion connections. A scope can hold several account connections, even of the same app, and they do not shadow each other or other kinds.

## OAuth apps

Settings > OAuth apps (`/settings/oauth-apps`) holds the apps registered at providers. Any signed-in person can add, edit or delete one.

1. At the provider, register an OAuth client with the **Redirect URI** shown in the dialog, such as `https://orchestrator.example.com/oauth/callback`.
2. Choose **New OAuth app**. Enter a name, the issuer URL, the client ID, the client secret and the scopes, separated by spaces.
3. Save. The server reads the endpoints from the issuer through OpenID Connect discovery, or OAuth authorization server metadata. If discovery fails, open **Advanced settings** and enter the authorization and token endpoints yourself.

Advanced settings:

- **Endpoints:** authorization, token, revocation (optional, used by unlink) and userinfo. All must be `https` URLs without a fragment.
- **Client authentication:** the secret in the `Authorization` header (default), in the request body, or none for a public client. A public client must use PKCE.
- **Use PKCE (S256):** on by default.
- **Account identity:** how a link learns which account signed in.
  - **ID token claims** reads the account ID and label from the ID token, by default `sub` and `email`. It needs the `openid` scope. The server checks the token's issuer, audience, nonce and expiry over the direct TLS response from the token endpoint; it does not verify the signature.
  - **Userinfo endpoint fields** reads them from the userinfo response. Dotted paths such as `profile.email` reach nested fields.
  - **Do not verify the account** skips the lookup. The connection shows **Account not verified**, and a reconnect can switch to a different account.
- **Extra authorization parameters:** up to 10 name and value pairs added to the sign-in URL, such as `access_type=offline` or `prompt=consent`. They cannot replace the parameters the server sets.
- **Access tokens do not expire:** for providers that issue long-lived access tokens without a refresh token.

The client secret is write-only and encrypted. Editing an app keeps the saved secret unless you enter a new one, or unless the token or revocation endpoint moves to another host: then you must enter the secret again.

### Editing and deleting apps

- A new client secret, name or scopes keeps every connection. Connections granted fewer scopes than the app now asks for show the missing scopes until their owner reconnects.
- A new client ID, authorization or token endpoint, account identity or account ID field sets every connection of the app to **Reconnect required**. So does a new issuer for ID token claims, a new userinfo endpoint for userinfo fields, or a revocation endpoint on another host. The dialog shows how many connections this affects before you save.
- Endpoints you leave unchanged are kept. A new issuer runs discovery again, and the dialog warns that connections may need to reconnect.
- When the provider rejects the client credentials during a refresh, the app shows **Credentials rejected**. Enter a new client secret to clear it.
- Deleting an app unlinks all its connections, after a confirmation that names them. See [Unlink](#unlink).

## Linking an account

1. In Settings > Integrations, choose **New integration** and the **OAuth account** service.
2. Choose the OAuth app, the owner scope and where native tools apply. The connection name is optional and defaults to the account's label, such as its email address.
3. Choose **Continue to sign in**. The provider's sign-in opens in the same tab. After you approve, the provider returns to `/oauth/callback`, which finishes the link and opens the new connection.

- You own the connection. Only the owner can reconnect, rename, move or unlink it. Other people see "Only <owner> can change this account."
- A sign-in link is single use, bound to your browser session and expires after 10 minutes. A replayed, expired or other-session callback is rejected and changes nothing.
- One account is linked at most once per app, across all people. Linking it again fails with "This account is already linked as <name>."
- If the app's tokens expire, the provider must return a refresh token. Otherwise linking fails with "The provider returned no refresh token." For some providers, add `access_type=offline` or `prompt=consent` as extra parameters.
- If scope access changed while you signed in, the link fails and you start again.

## The connection page

The detail page of an account connection shows the auth mode, the OAuth app, the account, the owner, the owner scope, when it was linked, the last refresh and the granted scopes. **Scope access** manages native reach and command grants as for other connections.

The owner's actions menu has:

- **Reconnect:** sign in again, for example to grant missing scopes. If the app verifies accounts, signing in as a different account fails with "Signed in as X, but this connection is Y. Nothing changed." A reconnect without a new refresh token keeps the old one, unless the provider rejected it: then the reconnect must return a new refresh token.
- **Rename.**
- **Move to another scope:** changes the owner scope after an access preview and deletes the connection's command grants.

Only the owner can change native reach and command grants of an account connection.

- **Unlink.**

## Tokens

- Access and refresh tokens are encrypted on the server. Refresh tokens and client secrets never reach an agent machine, handler, transcript or log.
- The server refreshes an access token 6 minutes before it expires, one refresh at a time per connection. A token response without `expires_in` counts as one hour.
- A rotated refresh token replaces the old one.
- A refresh that finishes after a reconnect or another refresh is discarded. A refresh that finishes after an unlink is discarded and its tokens are revoked when the app has a revocation endpoint. Tokens from a failed link or reconnect are discarded without revocation, because they can share a grant with a live connection.
- When the provider answers a refresh with `invalid_grant` or `unauthorized_client`, the connection shows **Reconnect required**, and commands with it fail until the owner reconnects. Other errors fail only that use.

## Unlink

Unlink revokes the tokens at the provider when the app has a revocation endpoint and the connection is not **Reconnect required**, then deletes the tokens, command grants and ownership records here. Access tokens already given to commands stay valid until they expire at the provider.

## Running commands

Agents that an account connection reaches get the `oauth_command` tool.

1. Call `oauth_command` with `{}`. The response lists each reachable connection with its `connectionId`, name, `commandAccess`, `reconnectRequired` and granted scopes.
2. Call it with `connectionId`, `command` and `args`. `command` is the absolute path of a program in `/usr/local/bin`, `/usr/bin` or `/bin`, such as `/usr/bin/curl`. `args` are literal strings, not a shell command. `cwd` is an optional absolute directory in the machine.

The command runs with only `PATH`, a temporary `HOME` and `OAUTH_ACCESS_TOKEN`, an access token valid for at least 5 more minutes. Providers whose access tokens last less than 5 minutes cannot run commands. It needs both native reach and a command grant for that connection. The token appears as `[secret connection credential]` in the returned output. The [command access warning](integrations.md#native-and-command-access) applies: the process can copy or send the token, so grant command access only to trusted scopes.

`args` are not expanded by a shell. To pass the token in a header, run a shell that reads the variable:

```json
{
  "connectionId": "5f0c3e7a-1b2d-4c3e-8f9a-0b1c2d3e4f5a",
  "command": "/bin/sh",
  "args": [
    "-c",
    "curl -sS -H \"Authorization: Bearer $OAUTH_ACCESS_TOKEN\" https://api.example.com/v1/me"
  ]
}
```
