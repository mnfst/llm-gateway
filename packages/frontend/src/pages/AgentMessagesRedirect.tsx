import { Navigate, useLocation, useParams } from '@solidjs/router';
import type { Component } from 'solid-js';

/**
 * Redirects the former /keys/:agentName/messages to the key's Requests tab,
 * /keys/:agentName/requests. Query params (like the `?request=` drawer
 * deep-link) are carried through.
 */
const AgentMessagesRedirect: Component = () => {
  const params = useParams<{ agentName: string }>();
  const location = useLocation();
  const target = () => {
    const query = location.search.startsWith('?') ? location.search : '';
    return `/keys/${encodeURIComponent(decodeURIComponent(params.agentName))}/requests${query}`;
  };
  return <Navigate href={target()} />;
};

export default AgentMessagesRedirect;
