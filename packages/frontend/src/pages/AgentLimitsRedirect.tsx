import { Navigate, useLocation, useParams } from '@solidjs/router';
import type { Component } from 'solid-js';
import { agentPath } from '../services/routing.js';

/**
 * Redirects /keys/:agentName/limits → /keys/:agentName/guardrails.
 * Keeps backward-compat for any bookmarks or links using the old path, query
 * and hash included, like the other legacy redirects.
 */
const AgentLimitsRedirect: Component = () => {
  const params = useParams<{ agentName: string }>();
  const location = useLocation();
  return (
    <Navigate
      href={`${agentPath(params.agentName, '/guardrails')}${location.search}${location.hash}`}
    />
  );
};

export default AgentLimitsRedirect;
