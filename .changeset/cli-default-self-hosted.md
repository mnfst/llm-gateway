---
'manifest': patch
---

The `mnfst` CLI now targets the Manifest on this machine (`http://localhost:2099`) when no server is named and you never logged in, instead of Manifest Cloud, which is closed to new accounts. A server you logged in to stays the one your commands use, and `mnfst login` without `--url` or `MANIFEST_URL` signs in to it again. On a first login, the CLI says how to install Manifest when none runs on this machine. A Manifest Cloud account signs in with `mnfst login --url https://app.manifest.build`.
