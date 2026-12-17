---
'manifest': patch
---

Tag management fixes: add or remove one tag without replacing the others (`set_tags` / `unset_tags`), forget tag pairs nothing uses, store each tag value in one spelling and refuse invisible characters, keep a tag limit's page reachable, refuse unknown MCP arguments, and say "key" in user-facing errors.
