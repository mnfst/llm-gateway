/** Every event `/api/v1/events` sends. 'ping' is the legacy generic one. */
export const STREAM_EVENTS = ['ping', 'message', 'agent', 'routing', 'mcp'] as const;
export type StreamEvent = (typeof STREAM_EVENTS)[number];

export const EVENTS_URL = '/api/v1/events';

/** Tab to worker: `hello` joins (or checks the worker is alive), `bye` leaves. */
export type TabMessage = 'hello' | 'bye';
/** Worker to tab: `ready` answers `hello`, anything else is a stream event. */
export type WorkerMessage = 'ready' | StreamEvent;
