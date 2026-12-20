import { describe, expect, it } from 'vitest';
import { hitTolerance, HIT_TOLERANCE_PX, overviewPadding, revealPadding } from '../../src/map';

/**
 * These constants decide whether the game is playable on a phone at all, so
 * they are pinned here instead of only living in the MapLibre setup.
 */
describe('hitTolerance', () => {
  it('keeps pixel precision for a mouse', () => {
    expect(hitTolerance(false)).toBe(HIT_TOLERANCE_PX);
  });

  it('gives a finger a radius it can actually hit', () => {
    expect(hitTolerance(true)).toBeGreaterThanOrEqual(24);
    expect(hitTolerance(true)).toBeGreaterThan(hitTolerance(false));
  });
});

describe('revealPadding', () => {
  it('keeps the street clear of the HUD and the reveal panel on a phone', () => {
    const padding = revealPadding({ clientWidth: 390, clientHeight: 844 });

    expect(padding.top).toBeGreaterThanOrEqual(100);
    expect(padding.bottom).toBeGreaterThanOrEqual(200);
    expect(padding.left).toBeLessThan(80);
    // the two vertical paddings must leave usable map between them
    expect(padding.top + padding.bottom).toBeLessThan(844 / 2);
  });

  it('does not exceed the viewport on a landscape phone', () => {
    const padding = revealPadding({ clientWidth: 844, clientHeight: 390 });

    expect(padding.top + padding.bottom).toBeLessThan(390);
    expect(padding.top).toBeGreaterThan(0);
    expect(padding.bottom).toBeGreaterThan(0);
  });

  it('stays sane for a tiny or unmeasured container', () => {
    const padding = revealPadding({ clientWidth: 0, clientHeight: 0 });

    for (const value of Object.values(padding)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('measured panels', () => {
  const phone = { clientWidth: 390, clientHeight: 664 };

  it('keeps the street above a reveal panel taller than any fixed guess', () => {
    // the reveal panel on an iPhone 13: about 255 px from the bottom edge
    const padding = revealPadding(phone, { top: 95, bottom: 255 });

    expect(padding.bottom).toBeGreaterThanOrEqual(255);
    expect(padding.top).toBeGreaterThanOrEqual(95);
  });

  it('always leaves a third of the screen for the map', () => {
    const padding = revealPadding(phone, { top: 300, bottom: 500 });

    expect(phone.clientHeight - padding.top - padding.bottom).toBeGreaterThanOrEqual(phone.clientHeight / 3 - 1);
    expect(padding.top).toBeGreaterThan(0);
    expect(padding.bottom).toBeGreaterThan(padding.top);
  });

  it('fits the city overview above the start panel', () => {
    const padding = overviewPadding(phone, { top: 0, bottom: 240 });

    expect(padding.bottom).toBeGreaterThanOrEqual(240);
    expect(padding.top).toBeLessThan(60);
  });
});
