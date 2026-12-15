---
'manifest': patch
---

`mnfst provider connect --auth-type subscription` now accepts `--credential-env` or `--credential-stdin`, so a subscription can be connected with a setup token from a script, CI or an agent. Without a credential flag it still signs in through the browser.
