import { expect, test, type Page } from '@playwright/test';

import { signInAsMockBuyer } from './support/auth';
import { expectNoHorizontalOverflow, expectShellUsable } from './support/layout';

/**
 * Merchant pages a signed-out visitor can read, in a real browser (API 3.17.0, Phase 35B).
 *
 * The journey this phase exists for: somebody who has never logged in opening a Privacy
 * Policy. Before 3.16.0 the only page endpoint required a Customer, so that URL answered
 * with an error no matter what the merchant published.
 *
 * `/pages/:slug` now means two things depending on who asks, and both are asserted here
 * from the browser - including that the authenticated reading is unchanged.
 */

const PRIVACY = '/pages/privacy-policy';
const TERMS = '/pages/terms-and-conditions';

function block(page: Page, type: string) {
  return page.locator(`[data-testid="page-block"][data-block-type="${type}"]`);
}

test.describe('a visitor with no session', () => {
  test('reads a legal page without signing in', async ({ page }) => {
    await page.goto(PRIVACY);

    await expect(page.getByTestId('storefront-page')).toHaveAttribute(
      'data-slug',
      'privacy-policy',
    );
    await expect(page.getByTestId('page-title')).toContainText('Privacy Policy');
    await expect(page.locator('body')).toContainText('How we handle your data');

    // Not bounced to sign-in, and not the session-unavailable page.
    await expect(page).toHaveURL(PRIVACY);
    await expect(page.getByTestId('login-submit')).toHaveCount(0);
  });

  test('is served inside the public shell', async ({ page }) => {
    await page.goto(PRIVACY);

    await expect(page.getByTestId('public-shell')).toBeVisible();
    await expect(page.getByTestId('secure-shell')).toHaveCount(0);
    // No account controls on a page reachable without an account.
    await expect(page.getByTestId('cart-action')).toHaveCount(0);
    await expect(page.getByTestId('user-menu-trigger')).toHaveCount(0);
  });

  test('calls the public endpoint and never the customer-scoped one', async ({ page }) => {
    const calls: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (url.includes('cms.get_public_page')) {
        calls.push('public');
      } else if (url.includes('cms.get_page')) {
        calls.push('customer');
      }
    });

    await page.goto(PRIVACY);
    await expect(page.getByTestId('storefront-page')).toBeVisible();

    // In mock mode the interceptor answers inside HttpClient, so this watches the mock's
    // own request log rather than the socket.
    const logged = await page.evaluate(() =>
      (
        (globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string }[] | undefined
      )
        ?.map((record) => record.rpcMethod)
        .filter(
          (method) =>
            method === 'yob_storefront.api.cms.get_page' ||
            method === 'yob_storefront.api.cms.get_public_page',
        ),
    );

    expect(logged).toEqual(['yob_storefront.api.cms.get_public_page']);
    expect(calls).not.toContain('customer');
  });

  test('sees the page without the blocks that describe one buyer', async ({ page }) => {
    await page.goto(PRIVACY);

    // The page holds a Product Grid. The backend drops it before projecting, and nothing
    // here explains the gap or leaves a placeholder where it was.
    await expect(page.getByTestId('page-block')).toHaveCount(1);
    await expect(block(page, 'rich_text')).toBeVisible();
    await expect(block(page, 'product_grid')).toHaveCount(0);
    await expect(page.getByTestId('item-card')).toHaveCount(0);
  });

  test('reads any merchant page, not a hardcoded pair of legal ones', async ({ page }) => {
    await page.goto(TERMS);

    await expect(page.getByTestId('page-title')).toContainText('Terms & Conditions');
    await expect(page.locator('body')).toContainText('Terms of trade');
  });

  test('gets the ordinary not-found state for an unknown or unpublished slug', async ({ page }) => {
    await page.goto('/pages/no-such-page');

    await expect(page.getByTestId('page-not-found')).toBeVisible();
    // One answer for both, so nothing reveals that a draft exists - and no raw code.
    await expect(page.locator('body')).not.toContainText('page_not_found');
  });

  test('finds no page at the root of the site', async ({ page }) => {
    // There is deliberately no `/:slug` catch-all: it would compete with products,
    // categories, account, orders and payment, and force a reserved-word list.
    await page.goto('/privacy-policy');

    await expect(page.locator('body')).toContainText('Page not found');
    await expect(page.getByTestId('storefront-page')).toHaveCount(0);
  });

  test('fits the viewport it is rendered at', async ({ page }) => {
    await page.goto(PRIVACY);
    await expect(page.getByTestId('storefront-page')).toBeVisible();

    await expectShellUsable(page);
    await expectNoHorizontalOverflow(page);
  });

  test('wears the merchant branding, not a bare frame', async ({ page }) => {
    await page.goto(PRIVACY);
    await expect(page.getByTestId('storefront-page')).toBeVisible();

    // Since API 3.17.0 the shell around a public page is the merchant's own: logo,
    // footer navigation and copyright all read from the public config.
    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(page.getByTestId('footer-menu')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toContainText(
      String(new Date().getFullYear()),
    );
  });

  test('navigates between public pages without re-reading the config', async ({ page }) => {
    await page.goto(PRIVACY);
    await expect(page.getByTestId('footer-menu')).toBeVisible();

    await page.getByTestId('footer-menu').getByTestId('destination-link').nth(1).click();
    await expect(page).toHaveURL(TERMS);
    await page.getByTestId('footer-menu').getByTestId('destination-link').first().click();
    await expect(page).toHaveURL(PRIVACY);

    // Branding is customer-independent and the session did not change, so navigation
    // must cost nothing. Three page views, one config request.
    const counts = await page.evaluate(() => {
      const log =
        ((globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string }[] | undefined) ?? [];
      return {
        config: log.filter((r) => r.rpcMethod.includes('cms.get_public_config')).length,
        menu: log.filter((r) => r.rpcMethod.includes('cms.get_public_menu')).length,
        pages: log.filter((r) => r.rpcMethod.includes('cms.get_public_page')).length,
      };
    });

    expect(counts.config).toBe(1);
    expect(counts.menu).toBe(1);
    // The page itself is re-read per slug, which is correct - it is the content.
    expect(counts.pages).toBe(3);
  });
});

test.describe('the same URL for a signed-in buyer', () => {
  test('keeps the secure shell and the customer-priced blocks', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: PRIVACY });

    // The regression this phase most easily causes: a public route swallowing the
    // authenticated one. A buyer still gets their own reading of the page.
    await expect(page.getByTestId('secure-shell')).toBeVisible();
    await expect(page.getByTestId('public-shell')).toHaveCount(0);
    await expect(page.getByTestId('page-block')).toHaveCount(2);
    await expect(block(page, 'product_grid')).toBeVisible();
    await expect(page.getByTestId('item-card').first()).toBeVisible();
  });

  test('reads the customer-scoped endpoint', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: PRIVACY });
    await expect(page.getByTestId('storefront-page')).toBeVisible();

    const logged = await page.evaluate(() =>
      (
        (globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string }[] | undefined
      )
        ?.map((record) => record.rpcMethod)
        .filter(
          (method) =>
            method === 'yob_storefront.api.cms.get_page' ||
            method === 'yob_storefront.api.cms.get_public_page',
        ),
    );

    expect(logged).toContain('yob_storefront.api.cms.get_page');
    expect(logged).not.toContain('yob_storefront.api.cms.get_public_page');
  });
});
