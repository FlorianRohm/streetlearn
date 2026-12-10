/** Screen-space distance from a point to a polyline, in CSS pixels. */
export interface ScreenPoint {
  x: number;
  y: number;
}

export function pointSegmentDistance(p: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function polylineDistance(p: ScreenPoint, points: readonly ScreenPoint[]): number {
  const first = points[0];
  if (!first) return Infinity;
  if (points.length === 1) return Math.hypot(p.x - first.x, p.y - first.y);
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    best = Math.min(best, pointSegmentDistance(p, points[i - 1]!, points[i]!));
  }
  return best;
}
