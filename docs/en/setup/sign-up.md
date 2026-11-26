---
title: Sign-up
description: "Who can sign in, why sign-up is off by default, and how to add a user."
order: 2
---

# Sign-up

Every signed-in user has full access: agents, secrets, model connections, integrations and agent machines, so sign-up is off by default.

- A sign-in code goes only to the email address of an existing user. Other addresses get the same response and no email.
- `.env.development` and the test suites turn sign-up on.
- To add a user, such as the first one on a new server, start the server with `AUTH_DISABLE_SIGN_UP=false`, sign in with the new address, then restart the server without the variable.
