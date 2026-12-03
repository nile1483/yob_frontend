import { expect, test, type Page } from '@playwright/test';

import { signInAsMockBuyer, signInWithMockFlags } from './support/auth';
import { expectNoHorizontalOverflow, expectShellUsable } from './support/layout';
import { merchantGroup, merchantLink, openMerchantNav, signOutFromHeader } from './support/header';

/**
 * Configurable branding and the merchant footer, in a real browser (API 3.17.0, Phase 35B).
 *
 * All three settings are blank on an unconfigured store, so every test here says which
 * state it is in: the mock answers `get_config` configured by default, and the
 * `store-unbranded`, `store-logo-broken` and `footer-menu-missing` scenarios cover the
 * rest.
 *
 * The footer presentation - top level, horizontal, centred, no dropdown - is Angular's
 * own decision rather than anything the backend publishes, which is exactly why it is
 * asserted at all three viewports.
 */

const CURRENT_YEAR = String(new Date().getFullYear());

function footerItems(page: Page) {
  return page.getByTestId('footer-menu-item');
}

test.describe('the storefront logo', () => {
  test('shows the configured logo in the header', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    const logo = page.getByTestId('store-logo-image');
    await expect(logo).toBeVisible();
    // Site-relative and unprefixed: the path the backend published, used as given.
    await expect(logo).toHaveAttribute('src', '/mock-media/store-logo.svg');
    await expect(page.getByTestId('store-logo-wordmark')).toHaveCount(0);

    // It really loaded, rather than rendering as a broken image box.
    const loaded = await logo.evaluate((node) => (node as HTMLImageElement).naturalWidth > 0);
    expect(loaded).toBe(true);
  });

  test('is the brand link, and goes home', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/orders' });

    const brand = page.getByTestId('brand-link');
    await expect(brand).toHaveAttribute('href', '/home');
    await expect(brand.getByTestId('store-logo-image')).toBeVisible();

    await brand.click();
    await expect(page).toHaveURL('/home');
  });

  test('does not distort the logo or change the header height', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    const logo = page.getByTestId('store-logo-image');
    const box = await logo.boundingBox();
    const intrinsic = await logo.evaluate((node) => {
      const img = node as HTMLImageElement;
      return { width: img.naturalWidth, height: img.naturalHeight };
    });

    expect(box).not.toBeNull();
    // The mock logo is 4:1. A box of its own would have squashed or cropped it; the
    // rendered ratio must still be the uploaded one.
    const rendered = (box?.width ?? 0) / (box?.height ?? 1);
    expect(rendered).toBeCloseTo(intrinsic.width / intrinsic.height, 1);

    // And it stays inside the one header height every page shares.
    const header = await page.getByTestId('secure-header').boundingBox();
    expect(box!.height).toBeLessThanOrEqual(48);
    expect(box!.y + box!.height).toBeLessThanOrEqual((header?.y ?? 0) + (header?.height ?? 0) + 1);

    await expectNoHorizontalOverflow(page);
  });

  test('keeps the bundled wordmark when no logo is configured', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=store-unbranded', { goTo: '/home' });

    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();
    await expect(page.getByTestId('store-logo-wordmark')).toContainText('Your Order Book');
    await expect(page.getByTestId('store-logo-image')).toHaveCount(0);
    // The brand is still a link home, whatever the merchant configured.
    await expect(page.getByTestId('brand-link')).toHaveAttribute('href', '/home');
  });

  test('falls back to the wordmark when a configured logo will not load', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=store-logo-broken', { goTo: '/home' });

    // The real merchant mistake: the setting still points at an attachment they deleted.
    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();
    await expect(page.getByTestId('store-logo-image')).toHaveCount(0);
    await expectShellUsable(page);
  });
});

test.describe('the footer copyright', () => {
  test('renders the configured line with the current year', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    const line = page.getByTestId('footer-copyright');
    await expect(line).toBeVisible();
    await expect(line).toContainText(`© ${CURRENT_YEAR} Example Trading Co.`);
    // The token is the storefront's to resolve; the server never formats a date.
    await expect(page.locator('body')).not.toContainText('{year}');
  });

  test('is text, not markup', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    // Nothing a merchant types in that field becomes an element.
    const html = await page.getByTestId('footer-copyright').innerHTML();
    expect(html).not.toContain('<');
  });

  test('renders nothing when the store configured none', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=store-unbranded', { goTo: '/home' });

    await expect(page.getByTestId('footer-copyright')).toHaveCount(0);
    // And no empty container in its place.
    await expect(page.getByTestId('storefront-footer')).toHaveCount(0);
    // The shell's own footer line is untouched.
    await expect(page.getByTestId('shell-footer')).toContainText('Ordering for');
  });
});

test.describe('the footer menu', () => {
  test('renders the configured top-level items, in the merchant order', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    await expect(page.getByTestId('footer-menu')).toBeVisible();
    const labels = await footerItems(page).evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-label')),
    );
    expect(labels).toEqual(['Privacy Policy', 'Terms & Conditions', 'About Us', 'Contact Us']);
  });

  test('renders no children and no dropdown', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    const footer = page.getByTestId('shell-footer');
    // The fixture's footer menu holds a group with a child. Neither appears, and there is
    // no trigger that could reveal them.
    await expect(footer).not.toContainText('Cookie Policy');
    await expect(footer).not.toContainText('Legal');
    await expect(footer.locator('button')).toHaveCount(0);
    await expect(footer.locator('[aria-expanded]')).toHaveCount(0);
  });

  test('is laid out as one centred horizontal row that may wrap', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    const list = page.getByTestId('footer-menu').locator('ul');
    const style = await list.evaluate((node) => {
      const computed = getComputedStyle(node);
      return {
        display: computed.display,
        direction: computed.flexDirection,
        wrap: computed.flexWrap,
        justify: computed.justifyContent,
      };
    });

    // Horizontal and centred at every viewport; wrapping is allowed rather than a
    // sideways scroll, because a footer is read rather than navigated along.
    expect(style.display).toBe('flex');
    expect(style.direction).toBe('row');
    expect(style.wrap).toBe('wrap');
    expect(style.justify).toBe('center');

    // Centred in the page, not merely in a left-aligned box.
    const box = await list.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    const listCentre = box!.x + box!.width / 2;
    expect(Math.abs(listCentre - viewport!.width / 2)).toBeLessThanOrEqual(2);
  });

  test('opens a storefront page from the footer', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    const link = page.getByTestId('footer-menu').getByTestId('destination-link').first();

    // The backend stores no SPA route for a storefront page, so this href was built on
    // the client from `target` alone.
    await expect(link).toHaveAttribute('href', '/pages/privacy-policy');

    await link.click();
    await expect(page).toHaveURL('/pages/privacy-policy');
    await expect(page.getByTestId('page-title')).toContainText('Privacy Policy');
  });

  test('opens the second legal page from the footer too', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    const terms = page.getByTestId('footer-menu').getByTestId('destination-link').nth(1);
    await expect(terms).toHaveAttribute('href', '/pages/terms-and-conditions');

    await terms.click();
    await expect(page).toHaveURL('/pages/terms-and-conditions');
    await expect(page.getByTestId('page-title')).toContainText('Terms & Conditions');
  });

  test('keeps an external footer link external, and safe', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    const external = page
      .getByTestId('footer-menu')
      .locator('[data-destination-type="external_url"]');

    await expect(external).toHaveAttribute('href', 'https://support.example.invalid/contact');
    await expect(external).toHaveAttribute('target', '_blank');
    await expect(external).toHaveAttribute('rel', /noopener/);
  });

  test('renders nothing when the configured menu has been retired', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=footer-menu-missing', { goTo: '/home' });

    // How a merchant switches the footer menu off without clearing the setting. No menu,
    // no error, and the copyright beside it is unaffected.
    await expect(page.getByTestId('footer-copyright')).toBeVisible();
    await expect(page.getByTestId('footer-menu')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('menu_not_found');
  });

  test('is usable, and still centred, on a phone', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    await expect(page.getByTestId('footer-menu')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Whatever it wraps to, every item is reachable and inside the viewport.
    const viewport = page.viewportSize();
    for (const item of await footerItems(page).all()) {
      const box = await item.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width).toBeLessThanOrEqual((viewport?.width ?? 0) + 1);
    }
  });
});

test.describe('the header menu is untouched by any of this', () => {
  test('still shows the merchant tree published under its own key', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });

    // The regression a second menu most easily causes: replacing, merging with or
    // re-keying the header's. The header tree is the `main` one, and nothing from the
    // footer menu appears in it.
    await openMerchantNav(page);
    await expect(merchantLink(page, 'Catalog')).toHaveAttribute('href', '/catalog');
    await expect(merchantLink(page, 'About Us')).toHaveAttribute('href', '/pages/about-us');

    const header = page.getByRole('banner');
    await expect(header).not.toContainText('Privacy Policy');
    await expect(header).not.toContainText('Terms & Conditions');
  });

  test('keeps its own dropdown behaviour', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });
    await openMerchantNav(page);

    // A group in the header still discloses its children, which is precisely what the
    // footer deliberately does not do. Reached through the shared helper so this holds in
    // the desktop row and in the phone drawer alike.
    const group = merchantGroup(page, 'Tools');
    await expect(group).toHaveAttribute('aria-expanded', 'false');

    await group.click();
    await expect(group).toHaveAttribute('aria-expanded', 'true');
    await expect(merchantLink(page, 'Fasteners')).toBeVisible();
  });

  test('asks for the two menus under two keys', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/home' });
    await expect(page.getByTestId('footer-menu')).toBeVisible();

    const keys = await page.evaluate(() =>
      (
        (globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string; params: Record<string, string> }[] | undefined
      )
        ?.filter((record) => record.rpcMethod.includes('cms.get_menu'))
        .map((record) => record.params['menu_key']),
    );

    expect(keys).toContain('main');
    expect(keys).toContain('footer');
    // One request for the header's tree, however many renderings of it the page has.
    expect(keys?.filter((key) => key === 'main')).toHaveLength(1);
  });
});

test.describe('a visitor with no session', () => {
  test('sees the merchant logo on the sign-in page', async ({ page }) => {
    await page.goto('/login');

    // The gap API 3.17.0 closed. `cms.get_config` still requires a session, so this is
    // `cms.get_public_config` - the first page a buyer ever sees is now the merchant's.
    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(page.getByTestId('store-logo-image')).toHaveAttribute(
      'src',
      '/mock-media/store-logo.svg',
    );
    await expect(page.getByTestId('store-logo-wordmark')).toHaveCount(0);
    await expect(page.getByTestId('login-submit')).toBeVisible();
  });

  test('sees the merchant footer on the sign-in page', async ({ page }) => {
    await page.goto('/login');

    await expect(page.getByTestId('footer-menu')).toBeVisible();
    await expect(footerItems(page)).toHaveCount(4);
    await expect(page.getByTestId('footer-copyright')).toContainText(
      `\u00a9 ${CURRENT_YEAR} Example Trading Co.`,
    );
    await expectShellUsable(page);
  });

  test('sees the merchant branding on a public storefront page', async ({ page }) => {
    await page.goto('/pages/privacy-policy');
    await expect(page.getByTestId('storefront-page')).toBeVisible();

    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(page.getByTestId('footer-menu')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toContainText(CURRENT_YEAR);

    // And it is the whole of the footer: since Phase 36C the public shell contributes no
    // line of its own, so what a visitor reads there is what the merchant configured.
    await expect(page.getByTestId('shell-footer')).toBeVisible();
    await expectShellUsable(page);
    await expectNoHorizontalOverflow(page);
  });

  test('reads the public column of the contract and nothing else', async ({ page }) => {
    await page.goto('/pages/privacy-policy');
    await expect(page.getByTestId('footer-menu')).toBeVisible();

    const cms = await page.evaluate(() =>
      (
        (globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string; params: Record<string, string> }[] | undefined
      )
        ?.filter((record) => record.rpcMethod.includes('.cms.'))
        .map((record) => record.rpcMethod),
    );

    expect(cms).toContain('yob_storefront.api.cms.get_public_config');
    expect(cms).toContain('yob_storefront.api.cms.get_public_menu');
    expect(cms).toContain('yob_storefront.api.cms.get_public_page');
    // All three authenticated siblings keep their gate, so asking would only 403.
    expect(cms).not.toContain('yob_storefront.api.cms.get_config');
    expect(cms).not.toContain('yob_storefront.api.cms.get_menu');
    expect(cms).not.toContain('yob_storefront.api.cms.get_page');
  });

  test('asks the public menu endpoint only for the footer key', async ({ page }) => {
    await page.goto('/pages/privacy-policy');
    await expect(page.getByTestId('footer-menu')).toBeVisible();

    const keys = await page.evaluate(() =>
      (
        (globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string; params: Record<string, string> }[] | undefined
      )
        ?.filter((record) => record.rpcMethod.includes('cms.get_public_menu'))
        .map((record) => record.params['menu_key']),
    );

    // `get_public_menu` authorises only the designated footer menu. The header's
    // category navigation stays behind the application gate.
    expect(keys).toEqual(['footer']);
  });

  test('opens both legal pages from the footer, still signed out', async ({ page }) => {
    await page.goto('/login');

    const privacy = page.getByTestId('footer-menu').getByTestId('destination-link').first();
    await expect(privacy).toHaveAttribute('href', '/pages/privacy-policy');
    await privacy.click();

    await expect(page).toHaveURL('/pages/privacy-policy');
    await expect(page.getByTestId('page-title')).toContainText('Privacy Policy');
    await expect(page.getByTestId('login-submit')).toHaveCount(0);

    const terms = page.getByTestId('footer-menu').getByTestId('destination-link').nth(1);
    await terms.click();
    await expect(page).toHaveURL('/pages/terms-and-conditions');
    await expect(page.getByTestId('page-title')).toContainText('Terms & Conditions');

    // Branding survived both navigations, and neither re-asked for the config.
    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toBeVisible();

    const configCalls = await page.evaluate(
      () =>
        (
          (globalThis as Record<string, unknown>)['__yobMockRequests'] as
            { rpcMethod: string }[] | undefined
        )?.filter((record) => record.rpcMethod.includes('cms.get_public_config')).length,
    );
    expect(configCalls).toBe(1);
  });

  test('keeps the footer usable on a phone', async ({ page }) => {
    await page.goto('/pages/privacy-policy');
    await expect(page.getByTestId('footer-menu')).toBeVisible();

    await expectNoHorizontalOverflow(page);
    const viewport = page.viewportSize();
    for (const item of await footerItems(page).all()) {
      const box = await item.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width).toBeLessThanOrEqual((viewport?.width ?? 0) + 1);
    }
  });

  test('falls back to the wordmark for a logo the backend will not publish', async ({ page }) => {
    // `public_logo_url()` answers `null` for an attachment the backend cannot positively
    // establish as a public file of the site, and since API 3.17.0 BOTH config endpoints
    // apply it - so this is a property of the stored value, not of the shell.
    await page.goto('/pages/privacy-policy?mockScenario=store-logo-refused');

    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();
    await expect(page.getByTestId('store-logo-image')).toHaveCount(0);
    // The rest of the branding is unaffected.
    await expect(page.getByTestId('footer-menu')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toBeVisible();
  });

  test('shows no merchant branding at all for an unconfigured store', async ({ page }) => {
    await page.goto('/pages/privacy-policy?mockScenario=store-unbranded');

    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();
    await expect(page.getByTestId('storefront-footer')).toHaveCount(0);
    // And since Phase 36C nothing of the application's own fills the gap: a store with
    // no footer menu configured gets no footer link at all, least of all a hardcoded
    // legal one. The landmark itself survives - it is the shell's, not the merchant's.
    await expect(page.getByRole('contentinfo')).toBeVisible();
    await expect(page.getByRole('contentinfo').getByRole('link')).toHaveCount(0);
    // And the page itself is unaffected.
    await expect(page.getByTestId('page-title')).toContainText('Privacy Policy');
  });
});

test.describe('the public payment shell', () => {
  test('wears the merchant branding, with no session at all', async ({ page }) => {
    // The payment route lives in the public shell, so it picks up the shared brand and
    // footer by composition rather than by anything payment-specific. Asserted because
    // the token in the URL is the credential here - this page must stay reachable with no
    // session, and it now renders the merchant's own frame while doing so.
    await page.goto('/payment/mock-checkout-token-0001');
    await page.waitForSelector('[data-testid="payment-summary"]');

    await expect(page.getByTestId('public-shell')).toBeVisible();
    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(page.getByTestId('footer-menu')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toContainText(CURRENT_YEAR);

    // And nothing about the payment itself changed.
    await expect(page.getByTestId('payment-money-requested')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('reads only the public branding endpoints there too', async ({ page }) => {
    await page.goto('/payment/mock-checkout-token-0001');
    await page.waitForSelector('[data-testid="payment-summary"]');

    const cms = await page.evaluate(() =>
      (
        (globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string }[] | undefined
      )
        ?.filter((record) => record.rpcMethod.includes('.cms.'))
        .map((record) => record.rpcMethod),
    );

    expect(cms).toContain('yob_storefront.api.cms.get_public_config');
    expect(cms).not.toContain('yob_storefront.api.cms.get_config');
    expect(cms).not.toContain('yob_storefront.api.cms.get_menu');
  });
});

test.describe('publication safety', () => {
  test('withholds a refused logo from a signed-in buyer too', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=store-logo-refused', { goTo: '/home' });

    // The authenticated config applies the same publication helper, so there is no
    // picture to reveal here either.
    await expect(page.getByTestId('secure-shell')).toBeVisible();
    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();
    await expect(page.getByTestId('store-logo-image')).toHaveCount(0);
    // And the rest of the merchant's branding still renders.
    await expect(page.getByTestId('footer-menu')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toContainText(CURRENT_YEAR);
  });

  test('signing in and out never reveals a refused logo', async ({ page }) => {
    await page.goto('/login?mockScenario=store-logo-refused');
    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();

    await signInWithMockFlags(page, 'mockScenario=store-logo-refused', { goTo: '/home' });
    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();
    await expect(page.getByTestId('store-logo-image')).toHaveCount(0);

    await signOutFromHeader(page);

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();
    await expect(page.getByTestId('store-logo-image')).toHaveCount(0);
  });

  test('publishes a safe logo to both shells', async ({ page }) => {
    // The other half of the same rule: nothing about the audience decides this, so a
    // logo the backend WILL publish appears before and after sign-in.
    await page.goto('/login');
    await expect(page.getByTestId('store-logo-image')).toBeVisible();

    await signInAsMockBuyer(page, { goTo: '/home' });
    await expect(page.getByTestId('store-logo-image')).toHaveAttribute(
      'src',
      '/mock-media/store-logo.svg',
    );
  });

  test('a published logo that fails to load is a different failure', async ({ page }) => {
    // `store-logo-broken` is the network case: the path IS published, and the browser
    // cannot fetch the file. Same fallback, different cause - and this one says nothing
    // about publication safety.
    const imageAttempts: number[] = [];
    page.on('response', (response) => {
      if (response.url().includes('no-such-logo.svg')) {
        imageAttempts.push(response.status());
      }
    });

    await page.goto('/login?mockScenario=store-logo-broken');
    await expect(page.getByTestId('store-logo-wordmark')).toBeVisible();

    // The config carried a URL and the browser went looking for it - which is exactly
    // what a refused logo never does, because there is no URL to try.
    expect(imageAttempts.length).toBeGreaterThan(0);
    expect(imageAttempts.every((status) => status >= 400)).toBe(true);

    // And the header shows the wordmark rather than a broken-image icon.
    await expect(page.getByTestId('store-logo-image')).toHaveCount(0);
  });
});

test.describe('across a sign-in and a sign-out', () => {
  test('keeps the merchant branding through both transitions', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toBeVisible();

    await signInAsMockBuyer(page, { goTo: '/home' });

    // Signed in: the authenticated config now, and the same mark and footer on screen.
    await expect(page.getByTestId('secure-shell')).toBeVisible();
    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(page.getByTestId('footer-menu')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toContainText(CURRENT_YEAR);

    await signOutFromHeader(page);

    // Signed out again: back on the public column, still branded.
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByTestId('store-logo-image')).toBeVisible();
    await expect(page.getByTestId('footer-copyright')).toContainText(CURRENT_YEAR);
  });

  test('switches endpoints rather than reusing the previous answer', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByTestId('footer-menu')).toBeVisible();

    await signInAsMockBuyer(page, { goTo: '/home' });
    await expect(page.getByTestId('footer-menu')).toBeVisible();

    const cms = await page.evaluate(() =>
      (
        (globalThis as Record<string, unknown>)['__yobMockRequests'] as
          { rpcMethod: string }[] | undefined
      )
        ?.filter((record) => record.rpcMethod.includes('.cms.'))
        .map((record) => record.rpcMethod),
    );

    // Both columns were used, each on its own side of the sign-in - which is the whole
    // transition, observable on the wire.
    expect(cms).toContain('yob_storefront.api.cms.get_public_config');
    expect(cms).toContain('yob_storefront.api.cms.get_config');
    expect(cms).toContain('yob_storefront.api.cms.get_public_menu');
    expect(cms).toContain('yob_storefront.api.cms.get_menu');
  });
});
