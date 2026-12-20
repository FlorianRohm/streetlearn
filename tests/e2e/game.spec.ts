import type { Page } from '@playwright/test';
import { expect, settle, test, waitForBoot } from './fixtures';

interface TestApi {
  target(): string;
  streetPoint(name: string): [number, number] | null;
  segmentCount(name: string): number;
  streetBounds(name: string): [number, number, number, number] | null;
  revealNames(): string[];
  revealSegments(): number;
  otherStreetPoint(target: string): { name: string; point: [number, number] } | null;
  preview(mode: 'core' | 'full', count: number): string[];
  isCurated(name: string): boolean;
  map: {
    jumpTo(options: { center: [number, number]; zoom: number }): void;
    project(point: [number, number]): { x: number; y: number };
    getCanvas(): HTMLCanvasElement;
    getBounds(): { contains(point: [number, number]): boolean };
    getZoom(): number;
    loaded(): boolean;
  };
}

/** The app runs with a bare style: real MapLibre, real hit-testing, no tile network. */
async function startCore(page: Page): Promise<void> {
  await page.goto('/?style=bare&test=1&seed=42');
  await expect(page.getByTestId('start-core')).toBeVisible();
  await expect(page.getByTestId('count-core')).toHaveText('173');
  await waitForBoot(page);
  await page.getByTestId('start-core').click();
  await expect(page.getByTestId('prompt')).not.toBeEmpty();
}

/** Centre the map on a street and return its screen position (viewport coordinates). */
async function centreOn(page: Page, name: string): Promise<{ x: number; y: number }> {
  const spot = await page.evaluate((street) => {
    const api = (window as unknown as { __streetlearn: TestApi }).__streetlearn;
    const lngLat = api.streetPoint(street);
    if (!lngLat) throw new Error(`no geometry for ${street}`);
    api.map.jumpTo({ center: lngLat, zoom: 15 });
    const canvas = api.map.getCanvas();
    const point = api.map.project(lngLat);
    const rect = canvas.getBoundingClientRect();
    return { x: point.x + rect.left, y: point.y + rect.top };
  }, name);
  await settle(page);
  return spot;
}

async function screenPointOf(page: Page, lngLat: [number, number]): Promise<{ x: number; y: number }> {
  return page.evaluate((target) => {
    const api = (window as unknown as { __streetlearn: TestApi }).__streetlearn;
    const point = api.map.project(target);
    const rect = api.map.getCanvas().getBoundingClientRect();
    return { x: point.x + rect.left, y: point.y + rect.top };
  }, lngLat);
}

async function targetName(page: Page): Promise<string> {
  const name = await page.getByTestId('prompt').textContent();
  if (!name) throw new Error('no target street');
  return name.trim();
}

test('clicking the target street reveals exactly that street and scores it', async ({ page }) => {
  await startCore(page);
  const target = await targetName(page);
  const spot = await centreOn(page, target);

  await page.mouse.click(spot.x, spot.y);

  await expect(page.getByTestId('reveal-name')).toHaveText(target);
  await expect(page.getByTestId('hud-score')).toHaveText('100 Punkte');

  // queryRenderedFeatures reads the last drawn frame: give it one
  await settle(page);
  const revealed = await page.evaluate(
    () => (window as unknown as { __streetlearn: TestApi }).__streetlearn.revealNames(),
  );
  expect(revealed).toEqual([target]);

  const highlighted = await page.evaluate(
    () => (window as unknown as { __streetlearn: TestApi }).__streetlearn.revealSegments(),
  );
  expect(highlighted).toBeGreaterThanOrEqual(1);
});

test('clicking a different street is a wrong guess and does not reveal anything', async ({ page }) => {
  await startCore(page);
  const target = await targetName(page);
  await centreOn(page, target);

  const other = await page.evaluate(
    (street) => (window as unknown as { __streetlearn: TestApi }).__streetlearn.otherStreetPoint(street),
    target,
  );
  expect(other, 'need a second street in view for this test').not.toBeNull();

  const spot = await screenPointOf(page, other!.point);
  await page.mouse.click(spot.x, spot.y);

  await expect(page.getByTestId('hud-score')).toHaveText('0 Punkte');
  await expect(page.getByTestId('reveal-name')).toBeHidden();
  // names the street that was hit, which may be a neighbour of the one aimed at
  await expect(page.locator('#toast')).toHaveText(/^Das war \S/);
  await expect(page.locator('#toast')).not.toContainText(target);
  await expect(page.getByTestId('attempt')).toContainText('Versuch 2 von 3');
});

test('the reveal frames every branch of the street', async ({ page }) => {
  await startCore(page);
  const target = await targetName(page);
  const spot = await centreOn(page, target);
  await page.mouse.click(spot.x, spot.y);
  await expect(page.getByTestId('reveal-name')).toHaveText(target);

  await page.waitForTimeout(1400); // let the camera animation finish

  const camera = await page.evaluate((street) => {
    const api = (window as unknown as { __streetlearn: TestApi }).__streetlearn;
    const box = api.streetBounds(street)!;
    const bounds = api.map.getBounds();
    return {
      zoom: api.map.getZoom(),
      southWest: bounds.contains([box[0], box[1]]),
      northEast: bounds.contains([box[2], box[3]]),
    };
  }, target);

  expect(Number.isFinite(camera.zoom)).toBe(true);
  expect(camera.zoom).toBeLessThanOrEqual(16.5);
  // both corners of the full extent are in view, so multi-part streets show all arms
  expect(camera.southWest).toBe(true);
  expect(camera.northEast).toBe(true);
});

test('core mode only deals curated streets, full mode also deals the rest', async ({ page }) => {
  await page.goto('/?style=bare&test=1&seed=42');
  await expect(page.getByTestId('count-full')).toHaveText('503');
  await expect(page.getByTestId('start-core')).toBeVisible();

  const sample = await page.evaluate(() => {
    const api = (window as unknown as { __streetlearn: TestApi }).__streetlearn;
    return {
      core: api.preview('core', 60),
      full: api.preview('full', 60),
    };
  });

  const coreCurated = await page.evaluate(
    (names) => names.map((name) => (window as unknown as { __streetlearn: TestApi }).__streetlearn.isCurated(name)),
    sample.core,
  );
  expect(coreCurated.every(Boolean)).toBe(true);
  const notCurated = sample.full.filter((name) => !sample.core.includes(name));
  expect(sample.core.length).toBe(60);
  expect(new Set(sample.core).size).toBe(60);
  expect(notCurated.length).toBeGreaterThan(0);
});

test('hovering snaps to the nearest street so a near miss still counts', async ({ page }) => {
  await startCore(page);
  const target = await targetName(page);
  const spot = await centreOn(page, target);

  // 8 px off the centre line: outside the painted line, inside the tolerance
  await page.mouse.move(spot.x + 8, spot.y);
  await settle(page);

  await page.mouse.click(spot.x + 8, spot.y);
  await expect(page.getByTestId('reveal-name')).toHaveText(target);
});

test('the give-up button shows the answer and awards nothing', async ({ page }) => {
  await startCore(page);
  const target = await targetName(page);

  await page.getByTestId('give-up').click();

  await expect(page.getByTestId('reveal-name')).toHaveText(target);
  await expect(page.getByTestId('hud-score')).toHaveText('0 Punkte');
  await expect(page.getByTestId('give-up')).toBeHidden();
  await expect(page.getByTestId('next')).toBeVisible();
});
