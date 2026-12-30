/** The Routing tab of a key: its steps, its routes and the answers held for a review. */
export function keyRoutingPath(keyName: string): string {
  return `/keys/${encodeURIComponent(keyName)}/routing`;
}

/**
 * The former Routing page of a key. It still holds what is being retired
 * (routing by complexity and by task), so it has no tab of its own.
 */
export function keyLegacyRoutingPath(keyName: string): string {
  return `${keyRoutingPath(keyName)}/legacy`;
}
