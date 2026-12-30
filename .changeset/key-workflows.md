---
"manifest": minor
---

A key's Routing tab is now a canvas. Its default route and each custom tier are steps on it: a custom tier is a branch of an If step that leads to its own model, with its fallbacks, parameters and response mode. Steps can be added before and after the model: connect guardrails (Presidio, Lakera Guard, Llama Guard, Amazon Bedrock Guardrails, Azure AI Content Safety and others) and decision models on the new Guardrails and Decision models pages, then mask personal data and put it back in the answer, stop a request or an answer, branch on a question, or hold an answer until a person has reviewed it. Keys keep their routing as it is until a change is saved on the canvas. `POST /v1/decisions` answers typed questions in OpenAI's Decisions format.
