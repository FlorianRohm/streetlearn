import type { RevealView, StatsView, SummaryView, UiPort } from './game';
import type { Mode } from './types';

export interface UiHandlers {
  onStart(mode: Mode): void;
  onNext(): void;
  onAbort(): void;
  onReveal(): void;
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
  private readonly startEl = byId('start');
  private readonly revealEl = byId('reveal');
  private readonly revealNameEl = byId('reveal-name');
  private readonly revealMetaEl = byId('reveal-meta');
  private readonly revealPointsEl = byId('reveal-points');
  private readonly revealListEl = byId('reveal-landmarks');
  private readonly summaryEl = byId('summary');
  private readonly summaryTextEl = byId('summary-text');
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
    byId('summary-again').addEventListener('click', () => this.handlers.onStart(this.lastMode));
    byId('summary-back').addEventListener('click', () => this.showStart());
  }

  setCounts(core: number, full: number): void {
    byId('count-core').textContent = `${core}`;
    byId('count-full').textContent = `${full}`;
  }

  showStart(): void {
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
    this.promptEl.textContent = view.prompt;
    this.giveUpEl.hidden = false;
    this.showStats(view);
  }

  showStats(view: StatsView): void {
    this.scoreEl.textContent = `${view.score} Punkte`;
    this.streakEl.textContent = view.streak > 0 ? `Serie ${view.streak}` : '';
    this.roundsEl.textContent = `${view.rounds} gefunden`;
  }

  showReveal(view: RevealView): void {
    this.revealNameEl.textContent = view.name;
    this.revealMetaEl.textContent = [
      view.district ? `Ortsteil ${view.district}` : '',
      view.segments > 1 ? `${view.segments} getrennte Abschnitte` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    this.giveUpEl.hidden = true;
    const attempts = `${view.attempts} Fehlversuch${view.attempts === 1 ? '' : 'e'}`;
    this.revealPointsEl.textContent = !view.solved
      ? `Aufgelöst · ${attempts}`
      : view.firstTry
        ? `+${view.points} Punkte`
        : `+${view.points} Punkte · ${attempts}`;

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
    this.revealEl.hidden = false;
    byId('reveal-next').focus({ preventScroll: true });
  }

  showSummary(view: SummaryView): void {
    this.revealEl.hidden = true;
    this.hud.hidden = true;
    this.startEl.hidden = true;
    this.summaryEl.hidden = false;
    const revealed = view.revealed > 0 ? ` · ${view.revealed} aufgelöst` : '';
    this.summaryTextEl.textContent =
      `${view.found} Straßen gefunden${revealed} · ${view.score} Punkte · ` +
      `längste Serie ${view.bestStreak} (${view.mode === 'full' ? 'alle Straßen' : 'Kernstraßen'})`;
  }

  toast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.hidden = false;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
    }, 1400);
  }

  setCursor(pointer: boolean): void {
    this.mapEl.style.cursor = pointer ? 'pointer' : '';
  }
}
