---
'manifest': patch
---

Gemini: a tool or `response_format` schema whose `enum` is numeric, boolean, nullable or includes an empty string no longer makes Google reject the whole request with a 400. Google defines `enum` as a list of strings, and the Gemini API only takes it on string fields with non-empty values, so the allowed values of any other field now go in its description.
