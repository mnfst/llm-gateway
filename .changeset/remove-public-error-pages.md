---
'manifest': patch
---

Remove the public error pages endpoints (`/api/v1/public/error-pages*` and the internal `/api/v1/internal/error-pages*` push API) along with the `MANIFEST_PUBLIC_STATS` and `ERROR_PAGE_PUSH_SECRET` settings. The marketing site's error pages are now generated elsewhere, so Manifest no longer stores or serves them. The `public_error_pages` table is left in place.
