import type { Hit, Verdict } from './types';

export const POINTS_BASE = 100;
export const POINTS_STEP = 25;
export const POINTS_MIN = 25;

/** Points for a round: every wrong guess costs one step, and so does the hint. */
export function pointsFor(attemptsBefore: number, hinted = false): number {
  return Math.max(POINTS_MIN, POINTS_BASE - POINTS_STEP * (attemptsBefore + (hinted ? 1 : 0)));
}

/** Among everything the pointer touched, which segment is the one under the cursor? */
export function nearestHit(hits: readonly Hit[], tolerancePx: number): Hit | null {
  let best: Hit | null = null;
  for (const hit of hits) {
    if (hit.distancePx > tolerancePx) continue;
    if (!best || hit.distancePx < best.distancePx) best = hit;
  }
  return best;
}

export function judge(target: string, hit: Hit | null): Verdict {
  if (!hit) return 'miss';
  return hit.name === target ? 'correct' : 'wrong';
}

/** Deterministic PRNG so a seed reproduces a whole sequence (and its tests). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = out[i]!;
    out[i] = out[j]!;
    out[j] = a;
  }
  return out;
}

/** Easy streets first: stable tier order, shuffled inside each tier. */
export function buildDeck(names: readonly string[], tierOf: (name: string) => number, rng: () => number): string[] {
  const byTier = new Map<number, string[]>();
  for (const name of names) {
    const tier = tierOf(name);
    const bucket = byTier.get(tier);
    if (bucket) bucket.push(name);
    else byTier.set(tier, [name]);
  }
  const tiers = [...byTier.keys()].sort((a, b) => a - b);
  const deck: string[] = [];
  for (const tier of tiers) deck.push(...shuffle(byTier.get(tier)!, rng));
  return deck;
}

export interface Sequence {
  next(): string;
  /** how many streets are in one full deck */
  readonly deckSize: number;
}

/**
 * Endless play: deal a tier-ordered deck, reshuffle when it runs out.
 * The same seed always produces the same sequence.
 */
export function createSequence(
  names: readonly string[],
  tierOf: (name: string) => number,
  seed: number,
): Sequence {
  if (names.length === 0) throw new Error('cannot build a sequence without streets');
  const rng = mulberry32(seed);
  let deck = buildDeck(names, tierOf, rng);
  let cursor = 0;
  let last: string | null = null;

  return {
    deckSize: names.length,
    next() {
      if (cursor >= deck.length) {
        deck = buildDeck(names, tierOf, rng);
        cursor = 0;
        // a new deck must not immediately repeat the street we just played
        if (deck.length > 1 && deck[0] === last) {
          const first = deck[0]!;
          deck[0] = deck[1]!;
          deck[1] = first;
        }
      }
      const name = deck[cursor++]!;
      last = name;
      return name;
    },
  };
}
