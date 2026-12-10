import type { GameData } from './data';
import { createSequence, judge, pointsFor, type Sequence } from './logic';
import type { PointerResult, StreetMapPort } from './map';
import type { Mode, Phase } from './types';

export interface RevealView {
  name: string;
  district: string;
  landmarks: Array<{ label: string; name: string | null }>;
  segments: number;
  points: number;
  attempts: number;
  firstTry: boolean;
}

export interface SummaryView {
  score: number;
  rounds: number;
  bestStreak: number;
  mode: Mode;
}

export interface StatsView {
  score: number;
  streak: number;
  rounds: number;
}

export interface UiPort {
  showPlaying(view: StatsView & { prompt: string }): void;
  showStats(view: StatsView): void;
  showReveal(view: RevealView): void;
  showSummary(view: SummaryView): void;
  toast(message: string): void;
  setCursor(pointer: boolean): void;
}

export interface StoragePort {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

const BEST_STREAK_KEY = 'streetlearn:v1:bestStreak';

export function browserStorage(): StoragePort {
  return {
    get(key) {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        /* private mode / disabled storage: not worth failing a round over */
      }
    },
  };
}

export class Game {
  phase: Phase = 'idle';

  private mode: Mode = 'core';
  private sequence: Sequence;
  private target = '';
  private attempts = 0;
  private score = 0;
  private streak = 0;
  private rounds = 0;
  private bestStreak = 0;

  constructor(
    private readonly data: GameData,
    private readonly map: StreetMapPort,
    private readonly ui: UiPort,
    private readonly seed: number,
    private readonly storage: StoragePort = browserStorage(),
  ) {
    this.sequence = createSequence(data.namesFor('core'), (name) => data.tierOf(name), seed);
    this.bestStreak = Number(this.storage.get(BEST_STREAK_KEY) ?? 0) || 0;

    this.map.onPointerMove((result) => this.handleMove(result));
    this.map.onPointerClick((result) => this.handleClick(result));
    this.map.onPointerLeave(() => {
      this.map.setHover(null);
      this.ui.setCursor(false);
    });
  }

  get best(): number {
    return this.bestStreak;
  }

  start(mode: Mode): void {
    this.mode = mode;
    this.sequence = createSequence(this.data.namesFor(mode), (name) => this.data.tierOf(name), this.seed);
    this.score = 0;
    this.streak = 0;
    this.rounds = 0;
    this.attempts = 0;
    this.map.setReveal(null);
    this.map.resetView();
    this.nextRound();
  }

  next(): void {
    if (this.phase !== 'revealed') return;
    this.nextRound();
  }

  abort(): void {
    this.phase = 'summary';
    this.map.setReveal(null);
    this.map.setHover(null);
    this.ui.showSummary({
      score: this.score,
      rounds: this.rounds,
      bestStreak: this.bestStreak,
      mode: this.mode,
    });
  }

  private nextRound(): void {
    this.target = this.sequence.next();
    this.attempts = 0;
    this.phase = 'playing';
    this.map.setReveal(null);
    this.map.setHover(null);
    this.ui.showPlaying({
      prompt: this.target,
      score: this.score,
      streak: this.streak,
      rounds: this.rounds,
    });
  }

  private handleMove(result: PointerResult): void {
    if (this.phase !== 'playing') {
      this.map.setHover(null);
      this.ui.setCursor(false);
      return;
    }
    this.map.setHover(result.hit?.segId ?? null);
    this.ui.setCursor(Boolean(result.hit));
  }

  private handleClick(result: PointerResult): void {
    if (this.phase !== 'playing') return;
    if (!result.settled) {
      this.ui.toast('Karte lädt noch …');
      return;
    }

    const verdict = judge(this.target, result.hit);
    if (verdict === 'correct') {
      this.revealRound();
      return;
    }
    if (verdict === 'wrong' && result.hit) {
      this.attempts += 1;
      this.streak = 0;
      this.map.flashWrong(result.hit.segId);
      this.ui.toast('Nicht diese Straße');
      return;
    }
    this.ui.toast('Keine Straße getroffen');
  }

  private revealRound(): void {
    const meta = this.data.index.streets[this.target];
    const points = pointsFor(this.attempts);
    const firstTry = this.attempts === 0;

    this.score += points;
    this.rounds += 1;
    if (firstTry) {
      this.streak += 1;
      if (this.streak > this.bestStreak) {
        this.bestStreak = this.streak;
        this.storage.set(BEST_STREAK_KEY, String(this.bestStreak));
      }
    } else {
      this.streak = 0;
    }

    this.phase = 'revealed';
    this.ui.showStats({ score: this.score, streak: this.streak, rounds: this.rounds });
    this.map.setHover(null);
    this.map.setReveal(this.target);
    this.map.flyToStreet(this.target);
    this.ui.setCursor(false);
    this.ui.showReveal({
      name: this.target,
      district: meta?.district ?? '',
      landmarks: (meta?.landmarks ?? []).map((l) => ({ label: l.label, name: l.name })),
      segments: meta?.segments ?? 0,
      points,
      attempts: this.attempts,
      firstTry,
    });
  }
}
