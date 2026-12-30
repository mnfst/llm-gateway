/** The Workflow tab of a key, where its steps and the answers held for a review are. */
export function keyWorkflowPath(keyName: string): string {
  return `/keys/${encodeURIComponent(keyName)}/workflow`;
}
