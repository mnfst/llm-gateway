/**
 * Shape of the connectors between steps: a horizontal S-curve from the right
 * edge of one step to the left edge of the next.
 */

/** How far the curve's control points sit from its ends. */
function bend(sx: number, tx: number): number {
  return Math.min(120, Math.max(36, (tx - sx) / 2));
}

/** SVG path of a connector from `(sx, sy)` to `(tx, ty)`. */
export function connectorPath(sx: number, sy: number, tx: number, ty: number): string {
  const dx = bend(sx, tx);
  return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
}

/** Point at `t` (0 to 1) along the connector drawn by `connectorPath`. */
export function pointOnConnector(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  t: number,
): { x: number; y: number } {
  const dx = bend(sx, tx);
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * sx + b * (sx + dx) + c * (tx - dx) + d * tx,
    y: a * sy + b * sy + c * ty + d * ty,
  };
}
