import { describe, expect, it } from 'vitest';
import { buildDeck, createSequence, judge, mulberry32, nearestHit, pointsFor } from '../../src/logic';
import type { Hit } from '../../src/types';

const hit = (name: string, segId: number, distancePx: number): Hit => ({ name, segId, distancePx });

describe('nearestHit', () => {
  it('ignores everything outside the tolerance and takes the closest inside', () => {
    const hits = [hit('A', 1, 3), hit('B', 2, 9), hit('C', 3, 25)];
    expect(nearestHit(hits, 12)?.segId).toBe(1);
  });

  it('returns null when nothing is within tolerance', () => {
    expect(nearestHit([hit('A', 1, 13)], 12)).toBeNull();
    expect(nearestHit([], 12)).toBeNull();
  });

  it('accepts a hit exactly on the tolerance boundary', () => {
    expect(nearestHit([hit('A', 1, 12)], 12)?.name).toBe('A');
  });
});

describe('judge', () => {
  const target = 'Königstraße';

  it('accepts any segment of the target street', () => {
    expect(judge(target, hit(target, 4711, 2))).toBe('correct');
  });

  it('rejects a different street even when it is very close', () => {
    expect(judge(target, hit('Kotterner Straße', 1, 0.5))).toBe('wrong');
  });

  it('reports a miss when the pointer hit nothing', () => {
    expect(judge(target, null)).toBe('miss');
  });
});

describe('pointsFor', () => {
  it('pays full points first try and degrades with wrong guesses', () => {
    expect(pointsFor(0)).toBe(100);
    expect(pointsFor(1)).toBe(75);
    expect(pointsFor(3)).toBe(25);
    expect(pointsFor(10)).toBe(25);
  });
});

describe('sequence', () => {
  const streets = [
    { name: 'leicht-1', tier: 1 },
    { name: 'leicht-2', tier: 1 },
    { name: 'leicht-3', tier: 1 },
    { name: 'mittel-1', tier: 2 },
    { name: 'mittel-2', tier: 2 },
    { name: 'schwer-1', tier: 3 },
  ];
  const names = streets.map((s) => s.name);
  const tierOf = (name: string) => streets.find((s) => s.name === name)?.tier ?? 1;

  it('is reproducible for the same seed', () => {
    const a = createSequence(names, tierOf, 42);
    const b = createSequence(names, tierOf, 42);
    const first = Array.from({ length: 18 }, () => a.next());
    const second = Array.from({ length: 18 }, () => b.next());
    expect(first).toEqual(second);
  });

  it('deals easy streets before hard ones within a deck', () => {
    const sequence = createSequence(names, tierOf, 7);
    const deck = Array.from({ length: names.length }, () => sequence.next());
    const tiers = deck.map(tierOf);
    expect(tiers).toEqual([...tiers].sort((x, y) => x - y));
    expect(new Set(deck).size).toBe(names.length);
  });

  it('keeps going forever and never repeats the street it just played', () => {
    const sequence = createSequence(names, tierOf, 3);
    let previous = sequence.next();
    for (let i = 0; i < 200; i++) {
      const next = sequence.next();
      expect(next).not.toBe(previous);
      previous = next;
    }
  });

  it('refuses to build an empty sequence', () => {
    expect(() => createSequence([], () => 1, 1)).toThrow();
  });
});

describe('buildDeck', () => {
  it('only uses the given random source, so it is deterministic', () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    const one = buildDeck(names, () => 1, mulberry32(11));
    const two = buildDeck(names, () => 1, mulberry32(11));
    expect(one).toEqual(two);
    expect(one.slice().sort()).toEqual(names.slice().sort());
  });
});
