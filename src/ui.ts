import type { MissedStreet, RevealView, StatsView, SummaryView, UiPort } from './game';
import type { Insets } from './map';
import type { Mode } from './types';

export interface UiHandlers {
  onStart(mode: Mode): void;
  onNext(): void;
  onAbort(): void;
  onReveal(): void;
  onHint(): void;
  onBack(): void;
  onReview(name: string): void;
  onRemember(on: boolean): void;
}

const TOUCH_INTRO =
  'Die Straßennamen sind ausgeblendet. Tippe auf die Straße, die gesucht ist. ' +
  'Mit zwei Fingern zoomst du hinein.';

/** German singular/plural for the handful of nouns the panels count. */
function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function attemptsText(n: number): string {
  return count(n, 'Fehlversuch', 'Fehlversuche');
}

function missedLabel(street: MissedStreet): string {
  if (!street.solved) return 'aufgelöst';
  return [street.attempts > 0 ? attemptsText(street.attempts) : '', street.hinted ? 'mit Tipp' : '']
    .filter(Boolean)
    .join(' · ');
}

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} missing from index.html`);
  return node as T;
}

export class Ui implements UiPort {
  private readonly mapEl = byId('map');
  private readonly hud = byId('hud');
  private readonly promptEl = byId('hud-prompt');
  private readonly scoreEl = byId('hud-score');
  private readonly streakEl = byId('hud-streak');
  private readonly roundsEl = byId('hud-rounds');
  private readonly attemptEl = byId('hud-attempt');
  private readonly startEl = byId('start');
  private readonly bootEl = document.getElementById('boot');
  private readonly revealEl = byId('reveal');
  private readonly revealNameEl = byId('reveal-name');
  private readonly revealMetaEl = byId('reveal-meta');
  private readonly revealPointsEl = byId('reveal-points');
  private readonly revealListEl = byId('reveal-landmarks');
  private readonly summaryEl = byId('summary');
  private readonly summaryTextEl = byId('summary-text');
  private readonly summaryRecordEl = byId('summary-record');
  private readonly summaryReviewEl = byId('summary-review');
  private readonly summaryMissedEl = byId('summary-missed');
  private readonly hintEl = byId('hud-hint');
  private readonly hintButtonEl = byId('hud-hint-button');
  private readonly giveUpEl = byId('hud-reveal');
  private readonly toastEl = byId('toast');
  private toastTimer = 0;
  private lastMode: Mode = 'core';

  constructor(private readonly handlers: UiHandlers) {
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
      button.addEventListener('click', () => {
        const mode = button.dataset.mode === 'full' ? 'full' : 'core';
        this.lastMode = mode;
        this.handlers.onStart(mode);
      });
    }
    byId('reveal-next').addEventListener('click', () => this.handlers.onNext());
    byId('hud-abort').addEventListener('click', () => this.handlers.onAbort());
    byId('hud-reveal').addEventListener('click', () => this.handlers.onReveal());
    this.hintButtonEl.addEventListener('click', () => this.handlers.onHint());
    byId('summary-again').addEventListener('click', () => this.handlers.onStart(this.lastMode));
    byId('summary-back').addEventListener('click', () => this.handlers.onBack());
    for (const toggle of this.rememberToggles()) {
      toggle.addEventListener('change', () => {
        this.setRemember(toggle.checked);
        this.handlers.onRemember(toggle.checked);
      });
    }

    // a phone has no pointer to move and nothing lights up before the tap
    if (window.matchMedia?.('(pointer: coarse)').matches) {
      byId('start-intro').textContent = TOUCH_INTRO;
    }
  }

  /** Start panel and summary each carry the switch; they always show the same state. */
  setRemember(on: boolean): void {
    for (const toggle of this.rememberToggles()) toggle.checked = on;
  }

  private rememberToggles(): HTMLInputElement[] {
    return [...document.querySelectorAll<HTMLInputElement>('.remember-toggle')];
  }

  setCounts(core: number, full: number): void {
    byId('count-core').textContent = `${core}`;
    byId('count-full').textContent = `${full}`;
  }

  showStart(): void {
    this.hideBoot();
    this.hud.hidden = true;
    this.revealEl.hidden = true;
    this.summaryEl.hidden = true;
    this.startEl.hidden = false;
  }

  showPlaying(view: StatsView & { prompt: string }): void {
    this.startEl.hidden = true;
    this.revealEl.hidden = true;
    this.summaryEl.hidden = true;
    this.hud.hidden = false;
    this.hud.classList.remove('is-revealed');
    this.promptEl.textContent = view.prompt;
    this.giveUpEl.hidden = false;
    this.hintEl.textContent = '';
    this.hintButtonEl.hidden = false;
    this.showStats(view);
  }

  showHint(district: string): void {
    this.hintEl.textContent = `Ortsteil ${district}`;
    this.hintButtonEl.hidden = true;
  }

  showStats(view: StatsView): void {
    this.scoreEl.textContent = `${view.score} Punkte`;
    this.streakEl.textContent = view.streak > 0 ? `Serie ${view.streak}` : '';
    this.roundsEl.textContent = `${view.rounds} gefunden`;
    this.attemptEl.textContent = `· Versuch ${view.attempt} von ${view.maxAttempts}`;
  }

  showReveal(view: RevealView): void {
    this.revealNameEl.textContent = view.name;
    this.revealMetaEl.textContent = [
      view.district ? `Ortsteil ${view.district}` : '',
      view.parts > 1 ? `${view.parts} getrennte Abschnitte` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    this.giveUpEl.hidden = true;
    this.hintButtonEl.hidden = true;
    const parts = [view.solved ? `+${view.points} Punkte` : 'Aufgelöst'];
    if (view.attempts > 0) parts.push(attemptsText(view.attempts));
    if (view.solved && view.hinted) parts.push('mit Tipp');
    this.revealPointsEl.textContent = parts.join(' · ');

    this.revealListEl.replaceChildren(
      ...view.landmarks.map((landmark) => {
        const item = document.createElement('li');
        const label = document.createElement('span');
        label.className = 'landmark-label';
        label.textContent = landmark.label;
        item.append(label);
        if (landmark.name) {
          const name = document.createElement('span');
          name.className = 'landmark-name';
          name.textContent = landmark.name;
          item.append(' ', name);
        }
        return item;
      }),
    );
    this.revealListEl.hidden = view.landmarks.length === 0;

    this.startEl.hidden = true;
    this.hud.hidden = false;
    // the question is answered in the panel below; the HUD keeps only the score
    this.hud.classList.add('is-revealed');
    this.revealEl.hidden = false;
    byId('reveal-next').focus({ preventScroll: true });
  }

  showSummary(view: SummaryView): void {
    this.revealEl.hidden = true;
    this.hud.hidden = true;
    this.startEl.hidden = true;
    this.summaryEl.hidden = false;
    this.summaryTextEl.textContent = [
      `${count(view.found, 'Straße', 'Straßen')} gefunden`,
      view.revealed > 0 ? `${view.revealed} aufgelöst` : '',
      `${view.score} Punkte`,
      `beste Serie ${view.runBest}`,
    ]
      .filter(Boolean)
      .join(' · ');
    this.summaryTextEl.append(` (${view.mode === 'full' ? 'alle Straßen' : 'Kernstraßen'})`);

    this.summaryRecordEl.textContent = view.newRecord
      ? `Neuer Rekord: Serie ${view.record}!`
      : view.record > 0
        ? view.remembered
          ? `Dein Rekord: Serie ${view.record}`
          : `Rekord in diesem Besuch: Serie ${view.record}`
        : '';
    this.summaryRecordEl.classList.toggle('is-new', view.newRecord);
    this.summaryRecordEl.hidden = !this.summaryRecordEl.textContent;

    this.summaryMissedEl.replaceChildren(
      ...view.missed.map((street) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'missed-street';
        const name = document.createElement('span');
        name.textContent = street.name;
        const label = document.createElement('span');
        label.className = 'missed-label';
        label.textContent = missedLabel(street);
        button.append(name, label);
        button.addEventListener('click', () => {
          for (const other of this.summaryMissedEl.querySelectorAll('.missed-street')) {
            other.classList.toggle('is-active', other === button);
          }
          this.handlers.onReview(street.name);
        });
        item.append(button);
        return item;
      }),
    );
    this.summaryReviewEl.hidden = view.missed.length === 0;
  }

  insets(): Insets {
    const box = this.mapEl.getBoundingClientRect();
    const top = this.hud.hidden ? 0 : this.hud.getBoundingClientRect().bottom - box.top;
    let bottom = 0;
    for (const panel of [this.startEl, this.revealEl, this.summaryEl]) {
      if (panel.hidden) continue;
      bottom = Math.max(bottom, box.bottom - panel.getBoundingClientRect().top);
    }
    return { top: Math.max(0, top), bottom: Math.max(0, bottom) };
  }

  toast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.hidden = false;
    window.clearTimeout(this.toastTimer);
    // a street name has to be read, not just noticed
    const duration = Math.min(3200, 1400 + message.length * 35);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
    }, duration);
  }

  setCursor(pointer: boolean): void {
    this.mapEl.style.cursor = pointer ? 'pointer' : '';
  }

  private hideBoot(): void {
    if (this.bootEl) this.bootEl.hidden = true;
  }
}
