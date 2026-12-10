import { describe, expect, it } from 'vitest';
import { pointSegmentDistance, polylineDistance } from '../../src/geometry';

describe('pointSegmentDistance', () => {
  it('is zero on the line', () => {
    expect(pointSegmentDistance({ x: 5, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(0);
  });

  it('measures the perpendicular distance inside the segment', () => {
    expect(pointSegmentDistance({ x: 5, y: 8 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(8, 9);
  });

  it('clamps to the endpoint beyond the segment ends', () => {
    // 4 px past the end and 3 px up -> 5
    expect(pointSegmentDistance({ x: 14, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(5, 9);
  });

  it('falls back to point distance for a degenerate segment', () => {
    expect(pointSegmentDistance({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(5, 9);
  });
});

describe('polylineDistance', () => {
  it('takes the nearest of all segments, so a dog-leg is still clickable', () => {
    const dogLeg = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(polylineDistance({ x: 103, y: 90 }, dogLeg)).toBeCloseTo(3, 9);
  });

  it('returns Infinity for an empty polyline and the point distance for a single vertex', () => {
    expect(polylineDistance({ x: 0, y: 0 }, [])).toBe(Infinity);
    expect(polylineDistance({ x: 3, y: 4 }, [{ x: 0, y: 0 }])).toBeCloseTo(5, 9);
  });

  it('does not care about the drawing order of the vertices', () => {
    const forward = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }];
    const backward = forward.slice().reverse();
    expect(polylineDistance({ x: 3, y: 4 }, forward)).toBeCloseTo(
      polylineDistance({ x: 3, y: 4 }, backward),
      9,
    );
  });
});
