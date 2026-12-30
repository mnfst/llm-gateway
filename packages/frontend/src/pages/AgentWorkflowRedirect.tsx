import { Navigate, useLocation, useParams } from '@solidjs/router';
import type { Component } from 'solid-js';
import { agentPath, safeDecodeURIComponent } from '../services/routing.js';

/**
 * Redirects /keys/:agentName/workflow → /keys/:agentName/routing: the Workflow
 * tab became the Routing tab. Query and hash are kept, like the other legacy
 * redirects. The router hands the name as the address spells it, so it is
 * decoded before it is encoded again.
 */
const AgentWorkflowRedirect: Component = () => {
  const params = useParams<{ agentName: string }>();
  const location = useLocation();
  const target = () =>
    `${agentPath(safeDecodeURIComponent(params.agentName), '/routing')}${location.search}${location.hash}`;
  return <Navigate href={target()} />;
};

export default AgentWorkflowRedirect;
