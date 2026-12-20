import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * These files are what makes the published page compliant, and none of them is
 * reachable from the app at runtime — so nothing else would notice if one got
 * dropped from `public/`.
 */
const read = (path: string) => readFileSync(path, 'utf8');

describe('published licensing files', () => {
  it('ships the MIT licence, identical to the repository copy', () => {
    const root = read('LICENSE');

    expect(root).toContain('MIT License');
    expect(root).toContain('Copyright (c) 2026');
    expect(read('public/LICENSE.txt')).toBe(root);
  });

  it('ships the licence of the bundled map library', () => {
    const notices = read('public/THIRD-PARTY-NOTICES.txt');

    expect(notices).toContain('maplibre-gl');
    expect(notices).toContain('BSD-3-Clause');
    expect(notices).toContain('MapLibre contributors');
    expect(notices).toContain('mapbox-gl-js');
  });

  it('ships the ODbL notice next to the street data', () => {
    const notice = read('public/data/LICENSE.txt');

    expect(notice).toContain('OpenStreetMap contributors');
    expect(notice).toContain('ODbL');
    expect(notice).toContain('https://www.openstreetmap.org/copyright');
  });

  it('keeps the repository data licence pointing at ODbL and the extract date', () => {
    const licence = read('LICENSE-DATA');

    expect(licence).toContain('Open Database License');
    expect(licence).toContain('Stand des Extrakts');
    expect(licence).toContain('public/data/LICENSE.txt');
    expect(licence).toContain('LICENSE');
  });
});

describe('published privacy notice', () => {
  const page = read('public/datenschutz.html');

  it('is linked from the start panel with a path that survives the relative base', () => {
    expect(read('index.html')).toContain('href="./datenschutz.html"');
  });

  it('names every third party the page talks to', () => {
    // if src/map.ts ever loads from another host, the notice has to say so
    expect(read('src/map.ts')).toContain('https://tiles.openfreemap.org/');
    expect(page).toContain('tiles.openfreemap.org');
    expect(page).toContain('GitHub Pages');
  });

  it('describes exactly the browser storage the game uses', () => {
    const key = /BEST_STREAK_KEY = '([^']+)'/.exec(read('src/game.ts'))?.[1];

    expect(key).toBeTruthy();
    expect(page).toContain(key);
  });

  it('mentions the offline cache of the installed app', () => {
    expect(page).toContain('Service Worker');
    expect(page).toContain('Kartenausschnitte');
  });

  it('loads nothing from outside the site itself', () => {
    // an inline script is fine (it only builds the mail link); fetched resources are not
    expect(page).not.toMatch(/<script\b[^>]*\bsrc=/i);
    expect(page).not.toMatch(/<(link|img|iframe)\b/i);
  });

  it('names a controller and never spells out the mail address', () => {
    expect(page).toContain('Florian Rohm');
    expect(page).not.toMatch(/\[(Vorname|E-Mail-Adresse)/);
    expect(page).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    expect(page).not.toContain('mailto:rohm');
  });
});
