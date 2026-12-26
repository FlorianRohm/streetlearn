import type { Page } from '@playwright/test';
import { expect, settle, test, waitForBoot } from './fixtures';

/**
 * Phone-sized viewport with touch. No hover exists here, so the tap itself has
 * to resolve the street — this is the path a mobile player actually takes.
 */
test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

interface PhoneApi {
  target(): string;
  streetPoint(name: string): [number, number] | null;
  revealNames(): string[];
  map: {
    jumpTo(options: { center: [number, number]; zoom: number }): void;
    project(point: [number, number]): { x: number; y: number };
    getCanvas(): HTMLCanvasElement;
    getZoom(): number;
  };
}

async function centreOn(page: Page, name: string): Promise<{ x: number; y: number }> {
  const spot = await page.evaluate((street) => {
    const api = (window as unknown as { __streetlearn: PhoneApi }).__streetlearn;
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

test('a tap on the street resolves the round on a phone viewport', async ({ page }) => {
  await page.goto('/?style=bare&test=1&seed=42');
  await expect(page.getByTestId('start-core')).toBeVisible();
  await waitForBoot(page);
  await page.getByTestId('start-core').tap();

  const target = (await page.getByTestId('prompt').textContent())?.trim();
  expect(target).toBeTruthy();
  const spot = await centreOn(page, target!);

  await page.touchscreen.tap(spot.x, spot.y);

  await expect(page.getByTestId('reveal-name')).toHaveText(target!);
  await expect(page.getByTestId('hud-score')).toHaveText('100 Punkte');

  // queryRenderedFeatures reads the last drawn frame: give it one
  await settle(page);
  const revealed = await page.evaluate(
    () => (window as unknown as { __streetlearn: PhoneApi }).__streetlearn.revealNames(),
  );
  expect(revealed).toEqual([target]);
});

test('the reveal panel and the give-up button fit the phone width', async ({ page }) => {
  await page.goto('/?style=bare&test=1&seed=42');
  await waitForBoot(page);
  await page.getByTestId('start-core').tap();

  const giveUp = page.getByTestId('give-up');
  await expect(giveUp).toBeVisible();
  await giveUp.tap();

  const panel = page.locator('#reveal');
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
});

test('the hint names the Ortsteil, moves the map there and keeps the street open', async ({ page }) => {
  await page.goto('/?style=bare&test=1&seed=42');
  await waitForBoot(page);
  await page.getByTestId('start-core').tap();
  const target = await page.getByTestId('prompt').textContent();
  const zoom = () =>
    page.evaluate(() =>
      (window as unknown as { __streetlearn: { map: { getZoom(): number } } }).__streetlearn.map.getZoom(),
    );
  const before = await zoom();

  await page.getByTestId('hint-button').tap();

  await expect(page.getByTestId('hint')).toContainText('Ortsteil ');
  await expect.poll(zoom).toBeGreaterThan(before);
  await expect(page.locator('#reveal')).toBeHidden();

  // the tinted streets do not get in the way of answering
  const spot = await centreOn(page, target!);
  await page.touchscreen.tap(spot.x, spot.y);
  await expect(page.getByTestId('reveal-name')).toHaveText(target!);
  await expect(page.getByTestId('hud-score')).toHaveText('75 Punkte');
});
