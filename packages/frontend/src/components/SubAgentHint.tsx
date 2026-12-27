import type { Component } from 'solid-js';

const DOCS_URL =
  'https://manifest.build/llm-gateway/docs/llm-gateway#sub-agents-and-multiple-agents';

/** For platforms where one config serves an agent and the sub-agents it starts. */
const SubAgentHint: Component = () => (
  <p class="setup-method__hint" style="margin: 16px 0 0;">
    Set this up once, on your main agent. Its sub-agents use the same connection, and running the
    setup again with another key replaces the first one.{' '}
    <a class="modal-card__field-link" href={DOCS_URL} target="_blank" rel="noopener noreferrer">
      Using several agents
    </a>
  </p>
);

export default SubAgentHint;
