// Browser-level regression test of the built app (web/dist), run in CI on every push.
// Uses the illustrative preview mode (?preview=1) so it needs no wallet and no RPC:
// it checks that every view renders, that nothing overflows on a phone and that the
// console stays clean. Screenshots are uploaded as a CI artifact.
import { test, expect } from '@playwright/test';

const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:4173/';
const views = ['signals', 'track', 'analyst', 'follower', 'keeper', 'verify'];

async function open(page, path = '?preview=1') {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/net::ERR|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route(/binance\.vision|coingecko\.com|bnbchain\.org|publicnode|relayer|fonts\./, (r) => r.abort());
  await page.addInitScript(() => localStorage.setItem('cs-welcome', '1'));
  await page.goto(BASE + path);
  await page.waitForSelector('.sig', { timeout: 20000 });
  return errors;
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1366, height: 900 } });
  test('all views render without errors', async ({ page }) => {
    const errors = await open(page);
    await expect(page.locator('[data-cipher] .cf-v')).toHaveCount(3);
    await expect(page.locator('.facts .fact')).toHaveCount(4);
    for (const v of views) {
      await page.click(`.tabs [data-tab="${v}"]`);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `e2e-out/desktop-${v}.png`, fullPage: true });
    }
    await page.click('.tabs [data-tab="track"]');
    await expect(page.locator('.sbar').first()).toBeVisible();
    await page.fill('[data-search]', 'btc'); await page.waitForTimeout(200); await expect(page.locator('.an').first()).toBeVisible(); await page.fill('[data-search]', '');
    await page.locator('.sbar').first().click();
    await expect(page.locator('.day-modal')).toBeVisible();
    await page.screenshot({ path: 'e2e-out/desktop-day-modal.png' });
    await page.click('[data-dm-close]');
    await page.click('[data-help]');
    await expect(page.locator('.wl')).toBeVisible();
    await page.click('[data-tutorial]');
    await expect(page.locator('.tour-card, .tour')).toBeVisible();
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  test('no horizontal overflow on any view', async ({ page }) => {
    const errors = await open(page);
    for (const v of views) {
      await page.click(`.tabs [data-tab="${v}"]`);
      await page.waitForTimeout(300);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw, `view ${v} overflows`).toBeLessThanOrEqual(360);
      await page.screenshot({ path: `e2e-out/phone-${v}.png`, fullPage: true });
    }
    await page.click('.tabs [data-tab="track"]');
    await page.locator('.sbar').nth(1).tap();
    await expect(page.locator('.day-tip')).toBeVisible();
    await page.click('[data-act="connect"]');
    await expect(page.locator('.wl-help')).toBeVisible();
    expect(errors, errors.join('\n')).toEqual([]);
  });
});
