import { expect, test, type Page } from '@playwright/test';

import { signInAsMockBuyer, signInWithMockFlags } from './support/auth';
import { signOutFromHeader } from './support/header';

/**
 * The merchant's browser-tab icon, in a real browser (API 3.19.0, Phase 37B).
 *
 * `<link rel="icon">` is the subject, which makes this different from every other
 * branding test here: the element is in `<head>` and never visible, so everything is
 * asserted on its attributes. The mock serves `/mock-media/store-favicon.svg`, a real
 * file, so a configured icon is one the browser genuinely fetched rather than a string
 * that happened to be written.
 *
 * ## What the three states are
 *
 * ```text
 * default scenario          /mock-media/store-favicon.svg
 * store-unbranded           favicon.ico   (bundled, nothing configured)
 * store-favicon-broken      favicon.ico   (configured, 404 behind it)
 * ```
 *
 * The last one is the case a `<link>` cannot report by itself - it fires neither `load`
 * nor `error` - so the applier probes with an `Image` first and the tab never shows a
 * broken icon. These tests are what hold that, because a mock whose file happened to
 * exist would pass either way.
 *
 * The icon is set from a document-level effect on the config store, so it is asserted on
 * each kind of page the storefront has rather than once: a route that had to remember to
 * set it would be the bug.
 */

/** What `index.html` ships. Every fallback here must come back to exactly this. */
const BUNDLED = 'favicon.ico';
const CONFIGURED = '/mock-media/store-favicon.svg';

function icon(page: Page) {
  return page.locator('link[rel="icon"]');
}

/** One icon link, never two: a second would leave the browser to pick. */
async function expectSingleIcon(page: Page): Promise<void> {
  await expect(icon(page)).toHaveCount(1);
}

test.describe('the configured favicon', () => {
  test('is applied on the sign-in page, before any session exists', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByTestId('login-submit')).toBeVisible();

    // Read through `cms.get_public_config`, so a visitor who never signs in still gets
    // the merchant's tab icon.
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);
    await expectSingleIcon(page);
  });

  test('carries the type its format implies, not the bundled hint', async ({ page }) => {
    await page.goto('/login');
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);

    // `index.html` declares `image/x-icon`. An SVG left under that hint tells the browser
    // something untrue about the bytes, and some browsers trust the hint over the file.
    await expect(icon(page)).toHaveAttribute('type', 'image/svg+xml');
  });

  test('is a path the browser can actually fetch', async ({ page }) => {
    await page.goto('/login');
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);

    // The whole point of a configured favicon is that it resolves. Asserted against the
    // server rather than the DOM, because an attribute proves nothing about the file.
    const response = await page.request.get(CONFIGURED);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('svg');
  });

  test('is applied inside the authenticated storefront', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    // The same field on `cms.get_config`. A buyer does not get a different tab icon.
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);
    await expectSingleIcon(page);
  });

  test('is applied on an anonymous content page', async ({ page }) => {
    await page.goto('/pages/privacy-policy');
    await expect(page.getByTestId('storefront-page')).toBeVisible();

    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);
  });

  test('is applied on the public payment page, with no session at all', async ({ page }) => {
    await page.goto('/payment/mock-checkout-token-0001');
    await page.waitForSelector('[data-testid="payment-summary"]');

    // The token in the URL is the only credential here. The tab still wears the
    // merchant's icon, and nothing about the payment changed.
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);
    await expect(page.getByTestId('payment-money-requested')).toBeVisible();
  });

  test('survives client-side navigation without being rewritten', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);

    await page.getByTestId('brand-link').click();
    await expect(page).toHaveURL(/\/home$/);

    // One config response, one icon. Navigation changes neither.
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);
    await expectSingleIcon(page);
  });
});

test.describe('the bundled favicon', () => {
  test('is kept when the merchant configured none', async ({ page }) => {
    await page.goto('/login?mockScenario=store-unbranded');
    await expect(page.getByTestId('login-submit')).toBeVisible();
    // The wordmark is the signal that the unbranded scenario really is in force.
    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();

    await expect(icon(page)).toHaveAttribute('href', BUNDLED);
    await expect(icon(page)).toHaveAttribute('type', 'image/x-icon');
  });

  test('is kept when the configured favicon will not load', async ({ page }) => {
    await page.goto('/login?mockScenario=store-favicon-broken');
    await expect(page.getByTestId('login-submit')).toBeVisible();

    // The merchant deleted the attachment and left the setting pointing at it. The tab
    // must not be pointed at the 404 - which is only possible because the applier asks
    // an `Image` before it writes.
    await expect(icon(page)).toHaveAttribute('href', BUNDLED);
    await expectSingleIcon(page);
  });

  test('a broken favicon leaves the logo alone', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=store-favicon-broken', { goTo: '/home' });

    // Two independent attachments. The header keeps the merchant's picture while the tab
    // falls back, which is what proves neither fallback is derived from the other.
    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(icon(page)).toHaveAttribute('href', BUNDLED);
  });

  test('a broken logo leaves the favicon alone', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=store-logo-broken', { goTo: '/home' });

    // The other direction of the same claim.
    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);
  });
});

test.describe('across a sign-in and a sign-out', () => {
  test('keeps the merchant icon through both transitions', async ({ page }) => {
    await page.goto('/login');
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);

    await signInAsMockBuyer(page, { goTo: '/home' });
    // Now from the authenticated endpoint. Nothing in the applier knows a sign-in
    // happened - the store's audience changed and the effect re-ran.
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);
    await expectSingleIcon(page);

    await signOutFromHeader(page);
    await expect(page.getByTestId('login-submit')).toBeVisible();

    // And back to the public endpoint, which publishes the same field.
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);
    await expectSingleIcon(page);
  });

  test('falls back on sign-out when the store has nothing configured', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=store-unbranded', { goTo: '/home' });
    await expect(icon(page)).toHaveAttribute('href', BUNDLED);

    await signOutFromHeader(page);
    await expect(page.getByTestId('login-submit')).toBeVisible();

    // Nothing was ever applied, so nothing has to be undone - and the bundled icon kept
    // both of its attributes throughout.
    await expect(icon(page)).toHaveAttribute('href', BUNDLED);
    await expect(icon(page)).toHaveAttribute('type', 'image/x-icon');
  });
});

test.describe('where the value comes from', () => {
  test('the bundle names no merchant favicon path', async ({ page }) => {
    await page.goto('/login');
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);

    // The reason changing the setting in YOB Store Settings needs no rebuild: the path
    // arrives in an API response, and the served document still carries only the bundled
    // icon. A build-time favicon would show up here.
    const document = await page.request.get('/index.html');
    expect(await document.text()).not.toContain(CONFIGURED);
  });

  test('the icon is set from the config response, not from the route', async ({ page }) => {
    await page.goto('/pages/privacy-policy');
    await expect(page.getByTestId('storefront-page')).toBeVisible();
    await expect(icon(page)).toHaveAttribute('href', CONFIGURED);

    const cms = await page.evaluate(() =>
      (
        (globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string }[] | undefined
      )
        ?.filter((record) => record.rpcMethod.includes('.cms.'))
        .map((record) => record.rpcMethod),
    );

    // One config call, the public one, and no authenticated config for a visitor.
    expect(cms).toContain('yob_storefront.api.cms.get_public_config');
    expect(cms).not.toContain('yob_storefront.api.cms.get_config');
  });
});
