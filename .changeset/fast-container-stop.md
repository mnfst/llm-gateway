---
'manifest': patch
---

`docker stop` and `docker compose down` take a second or two when the gateway is idle, instead of 10 seconds and a forced kill. The gateway now exits by itself once running answers are finished, after waiting up to 5 seconds for their logs and recordings. Docker still cuts an answer that outlasts its stop timeout. The bundled compose file sets `SHUTDOWN_DRAIN_MS=0`, because a single container has no replica to hand traffic to; the image default stays at 10000 for installs behind a load balancer.
