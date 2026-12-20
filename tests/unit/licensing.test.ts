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
  // whitespace collapsed: the HTML is wrapped mid-sentence
  const page = read('public/datenschutz.html').replace(/\s+/g, ' ');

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

  it('mentions the offline cache, and only for the installed app', () => {
    expect(page).toContain('Service Worker');
    expect(page).toContain('nur in der installierten App');
    expect(page).toContain('damit sie offline startet');
    expect(page).toContain('auch ohne Verbindung sehen');
    // the offer to install already says what the app stores
    expect(read('index.html').replace(/\s+/g, ' ')).toContain('Kartenausschnitte, die du in ihr ansiehst');
    // an uninstall does not reliably clear site data on every platform
    expect(page).not.toMatch(/deinstall/i);
  });

  it('names the tile operator, its processor and its own notice', () => {
    expect(page).toContain('Hyperknot Software Kft.');
    expect(page).toContain('Cloudflare');
    expect(page).toContain('https://openfreemap.org/privacy/');
    expect(page).toContain('nicht Ihren Standort');
    // only tile URLs reveal the map area; fonts and symbols do not
    expect(page).toContain('Bei Kartenkacheln lässt die angefragte');
  });

  it('asks for consent before storing the record, as the game does', () => {
    expect(page).toContain('Bestleistung auf diesem Gerät merken');
    expect(page).toContain('§ 25 Abs. 1 TDDDG');
    expect(read('index.html')).toContain('Bestleistung auf diesem Gerät merken');
  });

  it('gives the right to object its own section and does not send people away', () => {
    expect(page).toContain('<h2>Widerspruchsrecht (Art. 21 DSGVO)</h2>');
    expect(page).not.toContain('in der Praxis');
  });

  it('loads nothing from outside the site itself', () => {
    // an inline script is fine (it only builds the mail link); fetched resources are not
    expect(page).not.toMatch(/<script\b[^>]*\bsrc=/i);
    expect(page).not.toMatch(/<(link|img|iframe)\b/i);
  });

  it('names a controller and never spells out the mail address', () => {
    expect(page).toContain('Florian Rohm');
    // the tagged address, so mail about the game can be filtered
    expect(page).toContain('data-user="rohm.florian+streetlearn"');
    expect(page).not.toMatch(/\[(Vorname|E-Mail-Adresse)/);
    // the providers' own public contacts may appear; ours never written out
    const addresses = page.match(/[\w.+-]+@[\w-]+\.[a-z]{2,}/gi) ?? [];
    expect(addresses.filter((address) => !address.endsWith('@openfreemap.org'))).toEqual([]);
    expect(page).not.toContain('googlemail.com');
    expect(page).not.toContain('mailto:rohm');
  });
});
