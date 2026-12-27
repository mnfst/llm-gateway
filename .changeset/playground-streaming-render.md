---
'manifest': patch
---

The Playground stays responsive while long answers stream. It used to redraw the whole answer for every token, so a long answer could freeze the page and finish long after the model did.
