export const RESPONSE_MODES = ['buffered', 'stream'] as const;

export type ResponseMode = (typeof RESPONSE_MODES)[number];

export const DEFAULT_RESPONSE_MODE: ResponseMode = 'buffered';
