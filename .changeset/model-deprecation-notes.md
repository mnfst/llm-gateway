---
'manifest': minor
---

Show when a model you route to is deprecated or scheduled for shutdown by its provider. A small tag appears next to the model's name on the Routing page and in the model picker, and the notification bell lists the models a harness still routes to once the shutdown is close or has passed. The data is a public catalogue read with a plain GET that sends nothing about your install; set `MODEL_DEPRECATIONS_DISABLED=true` to turn it off or `MODEL_DEPRECATIONS_URL` to read it from your own mirror.
