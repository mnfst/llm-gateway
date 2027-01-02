---
'manifest': patch
---

The `mnfst` CLI now targets the Manifest on this machine (`http://localhost:2099`) when no server is named, instead of Manifest Cloud, which is closed to new accounts. `mnfst login` without `--url` signs in again to the server of the last login, and says how to install Manifest when none runs on this machine. A Manifest Cloud account signs in with `mnfst login --url https://app.manifest.build`.
