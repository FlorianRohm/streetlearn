import type { GameData } from './data';
import { createSequence, judge, pointsFor, type Sequence } from './logic';
import type { Insets, PointerResult, StreetMapPort } from './map';
import type { Mode, Phase } from './types';

/** Three misses and the round reveals itself: without the answer there is nothing to learn. */
export const MAX_ATTEMPTS = 3;

export interface RevealView {
  name: string;
  district: string;
  landmarks: Array<{ label: string; name: string | null }>;
  /** pieces of road that do not touch each other; 1 for an ordinary street */
  parts: number;
  points: number;
  attempts: number;
  /** the Ortsteil was shown before the round ended */
  hinted: boolean;
  firstTry: boolean;
  /** false when the street was given up / revealed after three misses */
  solved: boolean;
}

/** A street that was not hit on the first try without help, kept so the summary can show it again. */
export interface MissedStreet {
  name: string;
  solved: boolean;
  attempts: number;
  hinted: boolean;
}

export interface SummaryView {
  score: number;
  found: number;
  revealed: number;
  /** longest first-try streak of this game */
  runBest: number;
  /** longest streak ever, across games (localStorage) */
  record: number;
  newRecord: boolean;
  /** whether the record is kept on this device or only for this visit */
  remembered: boolean;
  missed: MissedStreet[];
  mode: Mode;
}

export interface StatsView {
  score: number;
  streak: number;
  rounds: number;
  /** 1-based number of the try the player is on */
  attempt: number;
  maxAttempts: number;
}

export interface UiPort {
  showStart(): void;
  showPlaying(view: StatsView & { prompt: string }): void;
  showStats(view: StatsView): void;
  showHint(district: string): void;
  showReveal(view: RevealView): void;
  showSummary(view: SummaryView): void;
  toast(message: string): void;
  setCursor(pointer: boolean): void;
  /** how much of the map the visible panels cover, so the camera can keep clear of them */
  insets(): Insets;
}

export interface StoragePort {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/**
 * The record survives the visit only if the player asks for it (§ 25 TDDDG:
 * a record across visits is not needed to play a round). The key itself is
 * the opt-in — present means "remember", absent means nothing is stored — so
 * there is no second key that would have to be stored to remember a "no".
 */
export const BEST_STREAK_KEY = 'streetlearn:v1:bestStreak';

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
    remove(key) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* see set() */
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
  private hinted = false;
  private score = 0;
  private streak = 0;
  private found = 0;
  private revealed = 0;
  /** best streak of this visit, or across visits once remembering is on */
  private bestStreak = 0;
  private remembering = false;
  private runBest = 0;
  private recordAtStart = 0;
  private missed: MissedStreet[] = [];

  constructor(
    private readonly data: GameData,
    private readonly map: StreetMapPort,
    private readonly ui: UiPort,
    private readonly seed: number,
    private readonly storage: StoragePort = browserStorage(),
  ) {
    this.sequence = createSequence(data.namesFor('core'), (name) => data.tierOf(name), seed);
    const stored = this.storage.get(BEST_STREAK_KEY);
    this.remembering = stored !== null;
    this.bestStreak = Number(stored ?? 0) || 0;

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

  get remembersRecord(): boolean {
    return this.remembering;
  }

  /** Opt in or out of keeping the record on this device; opting out deletes it. */
  setRememberRecord(on: boolean): void {
    this.remembering = on;
    if (on) this.storage.set(BEST_STREAK_KEY, String(this.bestStreak));
    else this.storage.remove(BEST_STREAK_KEY);
  }

  start(mode: Mode): void {
    this.mode = mode;
    this.sequence = createSequence(this.data.namesFor(mode), (name) => this.data.tierOf(name), this.seed);
    this.score = 0;
    this.streak = 0;
    this.found = 0;
    this.revealed = 0;
    this.attempts = 0;
    this.runBest = 0;
    this.recordAtStart = this.bestStreak;
    this.missed = [];
    this.map.setReveal(null);
    this.nextRound();
    this.map.resetView(this.ui.insets());
  }

  next(): void {
    if (this.phase !== 'revealed') return;
    this.nextRound();
  }

  abort(): void {
    this.phase = 'summary';
    this.map.setDistrict(null);
    this.map.setReveal(null);
    this.map.setHover(null);
    this.ui.showSummary({
      score: this.score,
      found: this.found,
      revealed: this.revealed,
      runBest: this.runBest,
      record: this.bestStreak,
      remembered: this.remembering,
      newRecord: this.bestStreak > this.recordAtStart,
      missed: [...this.missed],
      mode: this.mode,
    });
    this.map.resetView(this.ui.insets());
  }

  /** Summary → start screen: the map goes back to the whole city. */
  backToStart(): void {
    this.phase = 'idle';
    this.map.setReveal(null);
    this.map.setHover(null);
    this.ui.showStart();
    this.map.resetView(this.ui.insets());
  }

  /** Show a street from the summary's list again; only meaningful on the summary. */
  review(name: string): void {
    if (this.phase !== 'summary') return;
    this.map.setReveal(name);
    this.map.flyToStreet(name, this.ui.insets());
  }

  private stats() {
    return {
      score: this.score,
      streak: this.streak,
      rounds: this.found,
      attempt: Math.min(this.attempts + 1, MAX_ATTEMPTS),
      maxAttempts: MAX_ATTEMPTS,
    };
  }

  private nextRound(): void {
    this.target = this.sequence.next();
    this.attempts = 0;
    this.hinted = false;
    this.phase = 'playing';
    this.map.setDistrict(null);
    this.map.setReveal(null);
    this.map.setHover(null);
    this.ui.showPlaying({ prompt: this.target, ...this.stats() });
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
      this.finishRound(true);
      return;
    }
    if (verdict === 'wrong' && result.hit) {
      this.attempts += 1;
      this.streak = 0;
      this.map.flashWrong(result.hit.segId);
      if (this.attempts >= MAX_ATTEMPTS) {
        // after three misses the round is over: seeing the answer is the point
        this.finishRound(false);
        this.ui.toast(`Das war ${result.hit.name}. Nach ${MAX_ATTEMPTS} Versuchen aufgelöst`);
        return;
      }
      // naming the wrong street gives nothing away and teaches one more name
      this.ui.showStats(this.stats());
      this.ui.toast(`Das war ${result.hit.name}`);
      return;
    }
    this.ui.toast('Keine Straße getroffen');
  }

  /**
   * Soft reveal: name the Ortsteil and show where it is, the street stays open.
   * Costs one step of points but no try. The streak neither grows nor breaks:
   * asking for help must not be as expensive as giving up.
   */
  hint(): void {
    if (this.phase !== 'playing' || this.hinted) return;
    const district = this.data.index.streets[this.target]?.district;
    if (!district) return;
    this.hinted = true;
    this.ui.showHint(district);
    this.map.setDistrict(district);
    // after the HUD has grown by the hint line
    this.map.flyToDistrict(district, this.ui.insets());
  }

  /** Player gives up on the current street and wants to learn it. */
  giveUp(): void {
    if (this.phase !== 'playing') return;
    this.finishRound(false);
  }

  private finishRound(solved: boolean): void {
    const meta = this.data.index.streets[this.target];
    const points = solved ? pointsFor(this.attempts, this.hinted) : 0;
    const firstTry = solved && this.attempts === 0 && !this.hinted;

    this.score += points;
    if (solved) this.found += 1;
    else this.revealed += 1;
    if (!firstTry) {
      this.missed.push({ name: this.target, solved, attempts: this.attempts, hinted: this.hinted });
    }
    if (firstTry) {
      this.streak += 1;
      this.runBest = Math.max(this.runBest, this.streak);
      if (this.streak > this.bestStreak) {
        this.bestStreak = this.streak;
        if (this.remembering) this.storage.set(BEST_STREAK_KEY, String(this.bestStreak));
      }
    } else if (!solved) {
      // a wrong guess has already reset it; a hint alone leaves it as it is
      this.streak = 0;
    }

    this.phase = 'revealed';
    this.ui.showStats(this.stats());
    this.map.setHover(null);
    this.map.setDistrict(null);
    this.map.setReveal(this.target);
    this.ui.setCursor(false);
    this.ui.showReveal({
      name: this.target,
      district: meta?.district ?? '',
      landmarks: (meta?.landmarks ?? []).map((l) => ({ label: l.label, name: l.name })),
      parts: meta?.parts ?? 1,
      points,
      attempts: this.attempts,
      hinted: this.hinted,
      firstTry,
      solved,
    });
    // after the panel is up: its real height decides where the street can go
    this.map.flyToStreet(this.target, this.ui.insets());
  }
}
