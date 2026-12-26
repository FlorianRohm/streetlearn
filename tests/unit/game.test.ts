// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildGameData, type GameData, type RawFeature } from '../../src/data';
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
const features = JSON.parse(readFileSync('public/data/streets.geojson', 'utf8')).features as RawFeature[];

const html = readFileSync('index.html', 'utf8');
const bodyMarkup = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '');

class FakeStorage implements StoragePort {
  private readonly values = new Map<string, string>();
  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.values.set(key, value);
  }
  remove(key: string): void {
    this.values.delete(key);
  }
  get size(): number {
    return this.values.size;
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
  setDistrict(district: string | null): void {
    this.calls.push(`district:${district ?? '-'}`);
  }
  flyToDistrict(district: string): void {
    this.calls.push(`flyDistrict:${district}`);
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
  lastCall(): string | undefined {
    return this.calls.at(-1);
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

function startGame(mode: Mode = 'core', seed = 42, customData?: GameData, stored: Record<string, string> = {}) {
  document.body.innerHTML = bodyMarkup;
  const data = customData ?? buildGameData(index, features);
  const map = new FakeMap();
  const storage = new FakeStorage();
  for (const [key, value] of Object.entries(stored)) storage.set(key, value);
  let game: Game | undefined;
  const ui = new Ui({
    onStart: (chosen) => game?.start(chosen),
    onNext: () => game?.next(),
    onAbort: () => game?.abort(),
    onReveal: () => game?.giveUp(),
    onHint: () => game?.hint(),
    onBack: () => game?.backToStart(),
    onReview: (name) => game?.review(name),
    onRemember: (on) => game?.setRememberRecord(on),
  });
  game = new Game(data, map, ui, seed, storage);
  ui.setRemember(game.remembersRecord);
  (document.querySelector(`[data-mode="${mode}"]`) as HTMLButtonElement).click();
  return { game, map, data, storage };
}

/** Plays complete rounds through the real UI and returns what was asked. */
function playSession(seed: number, rounds: number, mode: Mode = 'core') {
  const context = startGame(mode, seed);
  const targets: string[] = [];
  for (let i = 0; i < rounds; i++) {
    const target = targetName();
    targets.push(target);
    context.map.click(hit(target));
    el('reveal-next').click();
  }
  return { ...context, targets };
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

    // the wrong street is named: it is not the answer, and it is one more name learnt
    expect(el('toast').textContent).toBe(`Das war ${other}`);
    expect(el('hud-attempt').textContent).toContain('Versuch 2 von 3');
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

describe('rounds and progress', () => {
  it('adds up score and streak over several rounds without storing anything', () => {
    const { targets, storage } = playSession(42, 3);

    expect(targets).toHaveLength(3);
    expect(new Set(targets).size).toBe(3);
    expect(el('hud-score').textContent).toBe('300 Punkte');
    expect(el('hud-streak').textContent).toBe('Serie 3');
    // remembering is opt-in: a game without it leaves the device untouched
    expect(storage.size).toBe(0);
  });

  it('reproduces the same street order for the same seed', () => {
    const first = playSession(1234, 8).targets;
    const second = playSession(1234, 8).targets;
    const other = playSession(999, 8).targets;

    expect(second).toEqual(first);
    expect(other).not.toEqual(first);
  });

  it('deals only streets that belong to the chosen mode', () => {
    const core = playSession(7, 6, 'core');
    const full = playSession(7, 6, 'full');

    expect(core.targets.every((name) => core.data.index.streets[name]!.curated)).toBe(true);
    expect(core.targets.every((name) => full.data.namesFor('full').includes(name))).toBe(true);
    expect(new Set(full.targets).size).toBe(6);
  });

  it('pays 50 points after two wrong guesses in the same round', () => {
    const { map } = startGame();
    const target = targetName();

    map.click(hit('Falsch A', 901));
    map.click(hit('Falsch B', 902));
    map.click(hit(target));

    expect(el('hud-score').textContent).toBe('50 Punkte');
    expect(el('hud-streak').textContent).toBe('');
  });

  it('clears the reveal as soon as the next street starts', () => {
    const { map } = startGame();
    map.click(hit(targetName()));
    el('reveal-next').click();

    expect(map.calls.at(-1)).toBe('reveal:-');
    expect(el('reveal').hidden).toBe(true);
  });

  it('shows the pointer cursor only while a street is hovered', () => {
    const { map } = startGame();

    map.move(hit('irgendeine Straße', 7));
    expect(el('map').style.cursor).toBe('pointer');

    map.move(null);
    expect(el('map').style.cursor).toBe('');
  });
});

describe('multi-part streets', () => {
  const name = 'Kaufbeurer Straße';

  function multiPartGame() {
    const stubIndex: StreetIndexFile = { ...index, streets: { [name]: index.streets[name]! } };
    const stubFeatures = features.filter((feature) => feature.properties?.name === name);
    return { data: buildGameData(stubIndex, stubFeatures), features: stubFeatures };
  }

  it('is the only street in this reduced deck, which makes the test deterministic', () => {
    const { data } = multiPartGame();
    expect(data.namesFor('core')).toEqual([name]);
    expect(data.byName.get(name)!.segIds.length).toBeGreaterThanOrEqual(2);
  });

  it('accepts any branch as an answer and names the number of parts', () => {
    const { data } = multiPartGame();
    const { map } = startGame('core', 42, data);
    const lastSegment = data.byName.get(name)!.segIds.at(-1)!;

    expect(targetName()).toBe(name);
    map.click({ name, segId: lastSegment, distancePx: 4 });

    expect(el('reveal').hidden).toBe(false);
    expect(el('reveal-name').textContent).toBe(name);
    expect(el('reveal-meta').textContent).toContain('getrennte Abschnitte');
    expect(el('hud-score').textContent).toBe('100 Punkte');
  });
});

describe('tipp', () => {
  it('shows the Ortsteil without revealing the street or using up a try', () => {
    const { map, data } = startGame();
    const target = targetName();
    const { district } = data.index.streets[target]!;

    el('hud-hint-button').click();

    expect(el('hud-hint').textContent).toBe(`Ortsteil ${district}`);
    expect(map.calls.slice(-2)).toEqual([`district:${district}`, `flyDistrict:${district}`]);
    expect(map.calls).not.toContain(`reveal:${target}`);
    expect(el('reveal').hidden).toBe(true);
    expect(el('hud-attempt').textContent).toContain('Versuch 1 von 3');
    expect(el('hud-hint-button').hidden).toBe(true);
  });

  it('costs 25 points, on top of wrong guesses', () => {
    const { map } = startGame();
    el('hud-hint-button').click();
    map.click(hit(targetName()));
    expect(el('hud-score').textContent).toBe('75 Punkte');
    expect(el('reveal-points').textContent).toBe('+75 Punkte · mit Tipp');

    el('reveal-next').click();
    el('hud-hint-button').click();
    map.click(hit('Falsch A', 901));
    map.click(hit('Falsch B', 902));
    map.click(hit(targetName()));
    expect(el('hud-score').textContent).toBe('100 Punkte');
  });

  it('neither extends nor breaks the streak', () => {
    const { map } = startGame();
    map.click(hit(targetName()));
    el('reveal-next').click();

    el('hud-hint-button').click();
    map.click(hit(targetName()));
    expect(el('hud-streak').textContent).toBe('Serie 1');

    el('reveal-next').click();
    map.click(hit(targetName()));
    expect(el('hud-streak').textContent).toBe('Serie 2');
  });

  it('is gone from HUD and map once the round is over, and available again in the next', () => {
    const { map } = startGame();
    el('hud-hint-button').click();
    map.click(hit(targetName()));
    expect(map.calls.filter((call) => call.startsWith('district:')).at(-1)).toBe('district:-');

    el('reveal-next').click();
    expect(el('hud-hint').textContent).toBe('');
    expect(el('hud-hint-button').hidden).toBe(false);
  });

  it('lists the street for review in the summary', () => {
    const { map } = startGame();
    const target = targetName();
    el('hud-hint-button').click();
    map.click(hit(target));
    el('hud-abort').click();

    const item = el('summary-missed').querySelector('li')!;
    expect(item.textContent).toContain(target);
    expect(item.textContent).toContain('mit Tipp');
  });
});

describe('auflösen', () => {
  it('reveals the target on demand without awarding points', () => {
    const { map } = startGame();
    const target = targetName();

    el('hud-reveal').click();

    expect(el('reveal').hidden).toBe(false);
    expect(el('reveal-name').textContent).toBe(target);
    expect(el('reveal-points').textContent).toContain('Aufgelöst');
    expect(el('hud-score').textContent).toBe('0 Punkte');
    expect(map.calls).toContain(`reveal:${target}`);
    expect(map.calls).toContain(`fly:${target}`);
    expect(el('hud-reveal').hidden).toBe(true);
  });

  it('ends the round automatically after three wrong streets', () => {
    const { map } = startGame();
    const target = targetName();

    map.click(hit('Erste falsche', 801));
    map.click(hit('Zweite falsche', 802));
    expect(el('reveal').hidden).toBe(true);

    map.click(hit('Dritte falsche', 803));

    expect(el('reveal').hidden).toBe(false);
    expect(el('reveal-name').textContent).toBe(target);
    expect(el('toast').textContent).toBe('Das war Dritte falsche. Nach 3 Versuchen aufgelöst');
    expect(el('reveal-points').textContent).toContain('3 Fehlversuche');
    // not the 25-point floor: giving up earns nothing
    expect(el('hud-score').textContent).toBe('0 Punkte');
  });

  it('does not end the round on clicks that hit no street at all', () => {
    const { map } = startGame();

    for (let i = 0; i < 5; i++) map.click(null);

    expect(el('reveal').hidden).toBe(true);
    expect(el('toast').textContent).toBe('Keine Straße getroffen');
  });

  it('keeps playing after a revealed street', () => {
    startGame();
    const first = targetName();

    el('hud-reveal').click();
    el('reveal-next').click();

    expect(el('reveal').hidden).toBe(true);
    expect(targetName()).not.toBe(first);
  });

  it('resets the streak and counts the street as revealed in the summary', () => {
    const { map } = startGame();
    map.click(hit(targetName()));
    el('reveal-next').click();
    expect(el('hud-streak').textContent).toBe('Serie 1');

    el('hud-reveal').click();
    expect(el('hud-streak').textContent).toBe('');

    el('reveal-next').click();
    el('hud-abort').click();

    expect(el('summary-text').textContent).toContain('1 Straße gefunden');
    expect(el('summary-text').textContent).toContain('1 aufgelöst');
  });

  it('does not count zero misses when the street is given up straight away', () => {
    startGame();

    el('hud-reveal').click();

    expect(el('reveal-points').textContent).toBe('Aufgelöst');
  });
});

describe('hud', () => {
  it('starts every round on the first of three tries', () => {
    const { map } = startGame();
    expect(el('hud-attempt').textContent).toContain('Versuch 1 von 3');

    map.click(hit('Falsch', 901));
    map.click(hit(targetName()));
    el('reveal-next').click();

    expect(el('hud-attempt').textContent).toContain('Versuch 1 von 3');
  });

  it('drops the answered question while the reveal panel shows the answer', () => {
    const { map } = startGame();
    expect(el('hud').classList.contains('is-revealed')).toBe(false);

    map.click(hit(targetName()));
    expect(el('hud').classList.contains('is-revealed')).toBe(true);

    el('reveal-next').click();
    expect(el('hud').classList.contains('is-revealed')).toBe(false);
  });

  it('moves the camera only once the reveal panel is up, so it can measure it', () => {
    const { map } = startGame();
    const target = targetName();

    map.click(hit(target));

    expect(el('reveal').hidden).toBe(false);
    expect(map.lastCall()).toBe(`fly:${target}`);
  });
});

describe('summary', () => {
  function finishWith(context: ReturnType<typeof startGame>, firstTry: boolean) {
    if (!firstTry) context.map.click(hit('Falsch', 777));
    context.map.click(hit(targetName()));
    el('reveal-next').click();
  }

  it('tells this game\'s streak apart from the all-time record', () => {
    const context = startGame();
    finishWith(context, true);
    finishWith(context, true);
    finishWith(context, false);
    el('hud-abort').click();

    expect(el('summary-text').textContent).toContain('beste Serie 2');
    expect(el('summary-record').classList.contains('is-new')).toBe(true);
    expect(el('summary-record').textContent).toBe('Neuer Rekord: Serie 2!');
  });

  it('does not call an old record new', () => {
    const context = startGame();
    finishWith(context, true);
    el('hud-abort').click();
    el('summary-again').click();
    el('hud-abort').click();

    expect(el('summary-text').textContent).toContain('beste Serie 0');
    expect(el('summary-record').textContent).toBe('Rekord in diesem Besuch: Serie 1');
    expect(el('summary-record').classList.contains('is-new')).toBe(false);
  });

  it('lists every street that was not a first-try hit, and shows it again on a tap', () => {
    const context = startGame();
    const hitFirst = targetName();
    finishWith(context, true);
    const missed = targetName();
    finishWith(context, false);
    const givenUp = targetName();
    el('hud-reveal').click();
    el('reveal-next').click();
    el('hud-abort').click();

    const items = [...el('summary-missed').querySelectorAll('li')].map((li) => li.textContent);
    expect(el('summary-review').hidden).toBe(false);
    expect(items).toEqual([`${missed}1 Fehlversuch`, `${givenUp}aufgelöst`]);
    expect(items.join()).not.toContain(hitFirst);

    (el('summary-missed').querySelectorAll('button')[1] as HTMLButtonElement).click();
    expect(context.map.calls.slice(-2)).toEqual([`reveal:${givenUp}`, `fly:${givenUp}`]);
  });

  it('hides the review list after a perfect game', () => {
    const context = startGame();
    finishWith(context, true);
    el('hud-abort').click();

    expect(el('summary-review').hidden).toBe(true);
  });

  it('takes the map back to the whole city on the way to the start screen', () => {
    const context = startGame();
    finishWith(context, false);
    el('hud-abort').click();
    el('summary-back').click();

    expect(el('start').hidden).toBe(false);
    expect(context.map.calls.slice(-2)).toEqual(['reveal:-', 'reset']);
  });
});

describe('reveal panel', () => {
  it('mentions separate sections only for streets that really have them', () => {
    const { map, data } = startGame();
    const target = targetName();
    map.click(hit(target));

    const parts = data.index.streets[target]!.parts;
    expect(el('reveal-meta').textContent?.includes('getrennte Abschnitte')).toBe(parts > 1);
  });
});

describe('remembering the record', () => {
  const KEY = 'streetlearn:v1:bestStreak';
  const toggle = (testId: string) => document.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement;
  const firstTryRound = (context: ReturnType<typeof startGame>) => {
    context.map.click(hit(targetName()));
    el('reveal-next').click();
  };

  it('starts switched off, on the start panel and in the summary', () => {
    startGame();

    expect(toggle('remember').checked).toBe(false);
    expect(toggle('remember-summary').checked).toBe(false);
  });

  it('stores the record of this visit at the moment it is switched on, and every new one after', () => {
    const context = startGame();
    firstTryRound(context);
    firstTryRound(context);
    expect(context.storage.get(KEY)).toBeNull();

    toggle('remember').checked = true;
    toggle('remember').dispatchEvent(new Event('change'));
    expect(context.storage.get(KEY)).toBe('2');
    expect(toggle('remember-summary').checked).toBe(true);

    firstTryRound(context);
    expect(context.storage.get(KEY)).toBe('3');
  });

  it('deletes the stored value when switched off', () => {
    const context = startGame('core', 42, undefined, { [KEY]: '7' });
    expect(toggle('remember').checked).toBe(true);

    toggle('remember-summary').checked = false;
    toggle('remember-summary').dispatchEvent(new Event('change'));

    expect(context.storage.get(KEY)).toBeNull();
    expect(toggle('remember').checked).toBe(false);
  });

  it('picks up a stored record on the next visit and calls it the record', () => {
    startGame('core', 42, undefined, { [KEY]: '7' });
    el('hud-abort').click();

    expect(el('summary-record').textContent).toBe('Dein Rekord: Serie 7');
  });
});
