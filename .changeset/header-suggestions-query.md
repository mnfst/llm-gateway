---
'manifest': patch
---

The header suggestions in "Create custom tier" load much faster for a key with a long history. For a key with more than 20,000 attempts with headers in the last 7 days, they come from the latest 20,000 only: a header that only older requests carried is no longer suggested, but you can still type it.
