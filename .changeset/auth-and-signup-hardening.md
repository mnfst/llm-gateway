---
'manifest': patch
---

Security fixes for sign-in, sign-up and provider connections:

- Discord login no longer links to an existing account when Discord has not verified the email address. Before, anyone could sign in as the owner of an address by putting it on a Discord account.
- A stored Kiro credential can no longer send the token refresh to another host through its region.
- An agent key can no longer enable for itself a subscription connection that was kept away from it or removed, nor replace that connection's stored token.
- On Manifest Cloud, the Playground needs a subscription like `/v1` does, sign-up refuses addresses that cannot receive mail (`example.com`, `.invalid`, `.test`…), and one IP can register at most 10 accounts a day.
