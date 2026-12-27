import { Navigate, useLocation } from '@solidjs/router';
import type { Component } from 'solid-js';
import { legacyKeyPath } from '../services/routing.js';

/**
 * Sends a legacy /agents/* or /harnesses/* address to its /keys home in one
 * hop. Reads the router's location rather than window.location, so an in-app
 * navigation (where window.location still holds the previous page) lands on
 * the same address as a full page load.
 */
const LegacyKeyRedirect: Component = () => {
  const location = useLocation();
  return <Navigate href={legacyKeyPath(location.pathname, location.search, location.hash)} />;
};

export default LegacyKeyRedirect;
