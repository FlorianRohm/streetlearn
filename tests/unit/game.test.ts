// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildGameData } from '../../src/data';
import { Game, type StoragePort } from '../../src/game';
import type { PointerResult, StreetMapPort } from '../../src/map';
import type { Hit, Mode, StreetIndexFile } from '../../src/types';
import { Ui } from '../../src/ui';

/**
 * Integration test through the real UI and the real controller with the real
 * committed data. Only the map boundary is doubled — everything a click does
 * inside the app (verdict, score, panel, toasts) runs for real.
 */
const index = JSON.parse(readFileSync('public/data/index.json', 'utf8')) as StreetIndexFile;
const features = JSON.parse(readFileSync('public/data/streets.geojson', 'utf8')).features;

const html = readFileSync('index.html', 'utf8');
const bodyMarkup = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));

class FakeStorage implements StoragePort {
  private readonly values = new Map<string, string>();
  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class FakeMap implements StreetMapPort {
  readonly calls: string[] = [];
  readonly hovered: Array<number | null> = [];
  private moveCb: ((result: PointerResult) => void) | null = null;
  private clickCb: ((result: PointerResult) => void) | null = null;

  onPointerMove(cb: (result: PointerResult) => void): void {
    this.moveCb = cb;
  }
  onPointerClick(cb: (result: PointerResult) => void): void {
    this.clickCb = cb;
  }
  onPointerLeave(): void {}
  setHover(segId: number | null): void {
    this.hovered.push(segId);
  }
  setReveal(name: string | null): void {
    this.calls.push(`reveal:${name ?? '-'}`);
  }
  flashWrong(segId: number): void {
    this.calls.push(`wrong:${segId}`);
  }
  flyToStreet(name: string): void {
    this.calls.push(`fly:${name}`);
  }
  resetView(): void {
    this.calls.push('reset');
  }

  click(hit: Hit | null, settled = true): void {
    this.clickCb?.({ hit, settled });
  }
  move(hit: Hit | null): void {
    this.moveCb?.({ hit, settled: true });
  }
}

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} missing`);
  return node;
}

function startGame(mode: Mode = 'core') {
  document.body.innerHTML = bodyMarkup;
  const data = buildGameData(index, features);
  const map = new FakeMap();
  let game: Game | undefined;
  const ui = new Ui({
    onStart: (chosen) => game?.start(chosen),
    onNext: () => game?.next(),
    onAbort: () => game?.abort(),
  });
  game = new Game(data, map, ui, 42, new FakeStorage());
  (document.querySelector(`[data-mode="${mode}"]`) as HTMLButtonElement).click();
  return { game, map, data };
}

function targetName(): string {
  return el('hud-prompt').textContent ?? '';
}

const hit = (name: string, segId = 1): Hit => ({ name, segId, distancePx: 1 });

describe('game flow', () => {
  beforeEach(() => {
    document.body.innerHTML = bodyMarkup;
  });

  it('starts with a curated street and hides the reveal panel', () => {
    const { data } = startGame('core');
    const target = targetName();

    expect(target.length).toBeGreaterThan(0);
    expect(data.index.streets[target]?.curated).toBe(true);
    expect(el('reveal').hidden).toBe(true);
    expect(el('hud').hidden).toBe(false);
    expect(el('hud-score').textContent).toBe('0 Punkte');
  });

  it('turns a correct click into a reveal with full points', () => {
    const { map } = startGame();
    const target = targetName();

    map.click(hit(target));

    expect(el('reveal').hidden).toBe(false);
    expect(el('reveal-name').textContent).toBe(target);
    expect(el('hud-score').textContent).toBe('100 Punkte');
    expect(map.calls).toContain(`reveal:${target}`);
    expect(map.calls).toContain(`fly:${target}`);
  });

  it('shows landmarks and district of the revealed street', () => {
    const { map, data } = startGame();
    const target = targetName();
    const meta = data.index.streets[target]!;

    map.click(hit(target));

    expect(el('reveal-meta').textContent).toContain(meta.district);
    expect(el('reveal-landmarks').children.length).toBe(meta.landmarks.length);
  });

  it('counts a click on another street as wrong and reveals nothing', () => {
    const { map } = startGame();
    const other = [...new Set(Object.keys(index.streets))].find((name) => name !== targetName())!;

    map.click(hit(other, 99));

    expect(el('toast').textContent).toBe('Nicht diese Straße');
    expect(el('reveal').hidden).toBe(true);
    expect(el('hud-score').textContent).toBe('0 Punkte');
    expect(map.calls).toContain('wrong:99');
    expect(map.calls).not.toContain('fly:' + other);
  });

  it('does not punish a click that hits no street at all', () => {
    const { map } = startGame();

    map.click(null);

    expect(el('toast').textContent).toBe('Keine Straße getroffen');
    expect(el('reveal').hidden).toBe(true);
    expect(el('hud-score').textContent).toBe('0 Punkte');
  });

  it('pays fewer points after a wrong guess in the same round', () => {
    const { map } = startGame();
    const target = targetName();

    map.click(hit('Irgendeine Straße', 98));
    map.click(hit(target));

    expect(el('reveal-name').textContent).toBe(target);
    expect(el('hud-score').textContent).toBe('75 Punkte');
  });

  it('moves on to the next street without revealing it', () => {
    const { map } = startGame();
    const first = targetName();
    map.click(hit(first));
    el('reveal-next').click();

    expect(el('reveal').hidden).toBe(true);
    expect(targetName()).not.toBe('');
    expect(targetName()).not.toBe(first);
    expect(el('hud-prompt').textContent).toBe(targetName());
  });

  it('highlights the hovered street segment and clears it over empty map', () => {
    const { map } = startGame();
    const target = targetName();

    map.move(hit(target, 7));
    map.move(null);

    expect(map.hovered).toContain(7);
    expect(map.hovered.at(-1)).toBeNull();
  });

  it('ignores clicks while a street is already revealed', () => {
    const { map } = startGame();
    const target = targetName();
    map.click(hit(target, 5));
    map.click(hit('Andere Straße', 6));

    expect(map.calls).not.toContain('wrong:6');
    expect(el('reveal-name').textContent).toBe(target);
    expect(el('hud-score').textContent).toBe('100 Punkte');
  });

  it('summarises the session on abort', () => {
    const { map } = startGame();
    const target = targetName();
    map.click(hit(target));
    el('reveal-next').click();
    map.click(hit(targetName()));
    el('hud-abort').click();

    expect(el('summary').hidden).toBe(false);
    expect(el('summary-text').textContent).toContain('2 Straßen gefunden');
    expect(el('summary-text').textContent).toContain('200 Punkte');
  });
});
