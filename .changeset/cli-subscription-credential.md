---
'manifest': patch
---

`mnfst provider connect --auth-type subscription` now accepts `--credential-env` or `--credential-stdin`, so a token subscription (such as a Claude setup token) can be connected from a script, CI or an agent. Browser sign-in subscriptions refuse a credential flag. Without a credential flag it still signs in through the browser.
