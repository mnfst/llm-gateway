---
'manifest': minor
---

Add `SIGNUPS_ENABLED` to control whether new accounts can register. Self-hosted installs now refuse new sign-ups (email and first-time social login) once the admin account exists; set `SIGNUPS_ENABLED=true` to let anyone who can reach the instance register again. Manifest Cloud stays open.
