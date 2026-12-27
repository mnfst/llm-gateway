---
'manifest': patch
---

The memory limit on request bodies in flight now counts the bytes the gateway really holds: what has arrived instead of the declared length, and the uncompressed size of compressed bodies. Compressed bodies can use up to half of the 512 MB.
