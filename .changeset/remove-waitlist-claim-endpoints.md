---
'manifest': patch
---

Remove the retired `POST /api/v1/waitlist/autofix/claim` and `POST /api/v1/waitlist/pivot/claim` endpoints. Older self-hosted dashboards that still post to them now get a 404.
