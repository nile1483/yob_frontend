import { mockPermissionError, mockSuccess, mockYobError, type MockReply } from '../core/mock-reply';
import type {
  PublicStoreConfigDto,
  StoreConfigDto,
} from '../../app/domains/content/contracts/store-config.types';
import type { MockContext, MockHandler } from '../core/mock-handler';
import {
  MOCK_BROKEN_FAVICON,
  MOCK_BROKEN_LOGO,
  MOCK_FOOTER_MENU,
  MOCK_FOOTER_MENU_KEY,
  MOCK_MENU,
  MOCK_MENU_KEY,
  MOCK_PAGES_BY_SLUG,
  MOCK_ROUTE_CONTENT,
  MOCK_STORE_CONFIG,
  toPublicPage,
} from '../fixtures/cms.fixture';

/**
 * CMS handlers.
 *
 * Store configuration, menus and merchant pages - each in an authenticated and a public
 * flavour since Phase 35B - plus system route content (Phase 25H).
 *
 * The three public handlers are **not** session-guarded and the three authenticated ones
 * are, exactly as the real endpoints behave. That asymmetry is the contract this phase
 * rests on, so a mock that blurred it would make a signed-out shell look like it worked
 * when it could not.
 */

/**
 * The authenticated config this scenario describes.
 *
 * Extracted so the public projection below cannot drift from it: the two endpoints must
 * agree about what the merchant configured, and only about *how much* of it each one
 * publishes.
 */
function storeConfig(ctx: MockContext): StoreConfigDto {
  if (ctx.scenario === 'store-unbranded') {
    return {
      ...MOCK_STORE_CONFIG,
      store_logo: null,
      store_favicon: null,
      footer_copyright: null,
      footer_menu: null,
    };
  }

  if (ctx.scenario === 'store-logo-refused') {
    // A configured logo the backend will not publish. `public_logo_url()` is applied by
    // **both** config endpoints, so the refusal is not a property of the public shell:
    // the same `null` reaches a signed-in buyer, and neither shell can show a picture the
    // other was refused. Modelled here, in the shared projection, for that reason.
    // The favicon is deliberately left configured: `public_logo_url()` is applied to each
    // field on its own, so one refused attachment says nothing about the other, and a
    // shell that dropped both would hide a store with a safe favicon and an unsafe logo.
    return { ...MOCK_STORE_CONFIG, store_logo: null };
  }

  if (ctx.scenario === 'store-logo-broken') {
    // Published and then unreachable - a different failure entirely. The path passed the
    // backend's allow-list, so both endpoints carry it; it is the browser that cannot
    // load the file. The fallback is the same, but the cause is the network, not security.
    return { ...MOCK_STORE_CONFIG, store_logo: MOCK_BROKEN_LOGO };
  }

  if (ctx.scenario === 'store-favicon-broken') {
    // Published and unreachable, the favicon's half of the case above. Independent of the
    // logo, which stays loadable here so the two fallbacks cannot be confused.
    return { ...MOCK_STORE_CONFIG, store_favicon: MOCK_BROKEN_FAVICON };
  }

  if (ctx.scenario === 'footer-menu-missing') {
    // The setting still names a menu; the menu itself is gone or disabled. That is how a
    // merchant turns the footer menu off, and the menu endpoints answer `menu_not_found`.
    return { ...MOCK_STORE_CONFIG, footer_menu: 'retired-footer' };
  }

  return MOCK_STORE_CONFIG;
}

/**
 * The five branding keys `cms.get_public_config` publishes, and nothing else.
 *
 * Projected key by key rather than by deleting fields from the authenticated payload,
 * which is how the backend builds it too - so a field added to `MOCK_STORE_CONFIG` later
 * cannot leak into the public response here any more than it can there.
 */
function publicStoreConfig(ctx: MockContext): PublicStoreConfigDto {
  const config = storeConfig(ctx);

  // A projection of the same settings, never a different decision about them. In
  // particular the logo: `public_logo_url()` is applied once on the backend, to the value
  // both endpoints publish, so there is deliberately no public-only logo rule here.
  return {
    store_name: config.store_name,
    store_logo: config.store_logo,
    store_favicon: config.store_favicon,
    footer_copyright: config.footer_copyright,
    footer_menu: config.footer_menu,
  };
}

/**
 * Which menus an anonymous visitor may resolve.
 *
 * Derived from the configured footer menu, exactly as the backend's own
 * `public_menu_keys()` is: a menu is public because the merchant put it in the public
 * shell, never because a client asked for it. So the header's key is absent from this
 * set by construction rather than by an exclusion rule somebody could forget.
 */
function publicMenuKeys(ctx: MockContext): ReadonlySet<string> {
  const key = publicStoreConfig(ctx).footer_menu;
  return new Set(key === null ? [] : [key]);
}

/**
 * `cms.get_config` - the store's settings.
 *
 * **Session-guarded**, because the real endpoint is: it carries
 * `require_application(STOREFRONT_APP)` and Phase 35B did not weaken it. A guest gets a
 * permission error and reads `get_public_config` instead; a mock that answered guests
 * here would hide a client calling the wrong endpoint for its shell.
 *
 * The scenarios it honours live in {@link storeConfig} and cover what a merchant can
 * configure and a correct request cannot choose between: everything blank, a logo that
 * will not load, and a footer menu whose target has been disabled.
 */
const getConfig: MockHandler = (ctx) => {
  const guard = requireSession(ctx);
  if (guard) {
    return guard;
  }

  return mockSuccess(storeConfig(ctx), { notice: 'Store config loaded' });
};

/**
 * `cms.get_public_config` - the merchant's branding, for a signed-out visitor (3.17.0).
 *
 * **Deliberately not session-guarded**, and it answers for a signed-in caller too: the
 * endpoint is public, and a mock that refused one would make the store's own
 * audience-switching untestable in the direction that matters least.
 *
 * It publishes **exactly five keys**. A client that started reading `default_currency`
 * from the public shell would find it missing here just as it is missing in production.
 */
const getPublicConfig: MockHandler = (ctx) =>
  mockSuccess(publicStoreConfig(ctx), { notice: 'Public store config loaded' });

/**
 * `cms.get_menu` - one published navigation tree.
 *
 * The fixture is already published output: disabled items, unresolvable destinations and
 * emptied groups have been removed by the backend, and this returns it as-is. The mock
 * does not re-run publication rules, because neither does the frontend.
 *
 * `menu_not_found` (404) covers an unknown key **and** a disabled menu. The contract
 * makes them deliberately indistinguishable, so the mock answers identically for both
 * rather than inventing a distinction a client might start relying on.
 *
 * Since Phase 35B it serves **two** keys, which is the whole footer-menu mechanism: there
 * is no footer-specific endpoint, and the footer's key arrives from `get_config` and comes
 * straight back here. The two trees are different content under different keys, so a
 * client that mixed them up is visible rather than plausible.
 *
 * `menu-missing` still breaks only the header's key. A footer menu that has been retired
 * is its own scenario, because a store may have one menu without the other.
 */
const getMenu: MockHandler = (ctx) => {
  const guard = requireSession(ctx);
  if (guard) {
    return guard;
  }

  const menuKey = ctx.params.get('menu_key');
  if (menuKey === null || menuKey === '') {
    return mockYobError('validation_failed', 'Menu key is required.', {
      field: 'menu_key',
      status: 422,
    });
  }

  if (menuKey === MOCK_FOOTER_MENU_KEY && ctx.scenario !== 'footer-menu-missing') {
    return mockSuccess(MOCK_FOOTER_MENU, { notice: 'Menu loaded' });
  }

  if (menuKey !== MOCK_MENU_KEY || ctx.scenario === 'menu-missing') {
    return mockYobError('menu_not_found', 'Menu not found.', {
      field: 'menu_key',
      status: 404,
    });
  }

  return mockSuccess(MOCK_MENU, { notice: 'Menu loaded' });
};

/**
 * `cms.get_public_menu` - the designated public menu, for a signed-out visitor (3.17.0).
 *
 * **Not session-guarded**, and narrower than the authenticated menu in exactly one way:
 * it authorises *which* menus it will answer for. The client proposes a key and the
 * server decides, so the header's `main` tree is refused here however the key is spelled
 * - which is the whole reason the backend added this endpoint instead of opening
 * `get_menu`.
 *
 * A key that is **not public**, a disabled menu and an unknown menu all answer the same
 * `menu_not_found`. The mock answers identically for all three rather than inventing a
 * distinction, because a client that could tell them apart could enumerate a merchant's
 * menus.
 */
const getPublicMenu: MockHandler = (ctx) => {
  const menuKey = ctx.params.get('menu_key');
  if (menuKey === null || menuKey === '') {
    return mockYobError('validation_failed', 'Menu key is required.', {
      field: 'menu_key',
      status: 422,
    });
  }

  const refused = mockYobError('menu_not_found', 'Menu not found.', {
    field: 'menu_key',
    status: 404,
  });

  if (!publicMenuKeys(ctx).has(menuKey)) {
    return refused;
  }

  // Designated public, so now the ordinary publication rules apply - including the
  // retired-menu scenario, where the setting still names a menu that is gone.
  if (menuKey === MOCK_FOOTER_MENU_KEY) {
    return mockSuccess(MOCK_FOOTER_MENU, { notice: 'Menu loaded' });
  }

  return refused;
};

/**
 * `cms.get_page` - one published page with its ordered blocks.
 *
 * The Product Grid's rows are embedded in the page, exactly as the backend embeds them:
 * a client that needed a second request per card would be visible here as a request this
 * handler never receives.
 *
 * `page_not_found` (404) covers unknown **and** unpublished, deliberately
 * indistinguishably - the same treatment `menu_not_found` gets.
 */
const getPage: MockHandler = (ctx) => {
  const guard = requireSession(ctx);
  if (guard) {
    return guard;
  }

  const slug = ctx.params.get('slug');
  if (slug === null || slug === '') {
    return mockYobError('validation_failed', 'Page slug is required.', {
      field: 'slug',
      status: 422,
    });
  }

  const page = MOCK_PAGES_BY_SLUG[slug];
  if (page === undefined) {
    return mockYobError('page_not_found', 'Page not found.', { field: 'slug', status: 404 });
  }

  return mockSuccess(page, { notice: 'Page loaded' });
};

/**
 * `cms.get_public_page` - the same published page, for a visitor with no session.
 *
 * **Deliberately not session-guarded.** This is the only page endpoint a guest may call,
 * and a mock that required a session would make the anonymous route untestable while
 * looking like it worked for signed-in tests.
 *
 * Two things it reproduces exactly, because both are the contract rather than decoration:
 *
 * - **customer-scoped blocks are dropped by type** before the page is returned, so the
 *   same slug answers with fewer blocks here than through `get_page`. Applied by the
 *   fixture's own projector, so mock and real cannot disagree about which types go;
 * - `page_not_found` (404) covers unknown **and** unpublished, indistinguishably - a
 *   guest must not be able to discover which drafts exist.
 */
const getPublicPage: MockHandler = (ctx) => {
  const slug = ctx.params.get('slug');
  if (slug === null || slug === '') {
    return mockYobError('validation_failed', 'Page slug is required.', {
      field: 'slug',
      status: 422,
    });
  }

  const page = MOCK_PAGES_BY_SLUG[slug];
  if (page === undefined) {
    return mockYobError('page_not_found', 'Page not found.', { field: 'slug', status: 404 });
  }

  return mockSuccess(toPublicPage(page), { notice: 'Page loaded' });
};

/**
 * `cms.get_route_content` - every content slot of ONE application route.
 *
 * Answers with **all** of a route's slots, empty ones included, exactly as the backend
 * does. That shape is the point: a client that asked per slot, or that only rendered
 * keys it happened to find, would pass against a thinner fixture and fail against the
 * real API. It is also what makes "one request per route" observable - a second call
 * for the same route shows up in the request log.
 *
 * `content_route_unknown` (422) covers both an unrecognised key and a deliberately
 * excluded flow - login, checkout, payment - which have no slots by decision.
 */
const getRouteContent: MockHandler = (ctx) => {
  const guard = requireSession(ctx);
  if (guard) {
    return guard;
  }

  if (ctx.scenario === 'route-content-unavailable') {
    return mockYobError('internal_server_error', 'Something went wrong.', { status: 500 });
  }

  const routeKey = ctx.params.get('route_key');
  if (routeKey === null || routeKey === '') {
    return mockYobError('validation_failed', 'Route key is required.', {
      field: 'route_key',
      status: 422,
    });
  }

  const content = MOCK_ROUTE_CONTENT[routeKey];
  if (content === undefined) {
    return mockYobError('content_route_unknown', 'Route cannot hold content.', {
      field: 'route_key',
      status: 422,
    });
  }

  return mockSuccess(content, { notice: 'Route content loaded' });
};

function requireSession(ctx: MockContext): MockReply | null {
  return ctx.session.isAuthenticated() ? null : mockPermissionError(ctx.rpcMethod);
}

export const CMS_HANDLERS: Readonly<Record<string, MockHandler>> = {
  'yob_storefront.api.cms.get_config': getConfig,
  'yob_storefront.api.cms.get_public_config': getPublicConfig,
  'yob_storefront.api.cms.get_menu': getMenu,
  'yob_storefront.api.cms.get_public_menu': getPublicMenu,
  'yob_storefront.api.cms.get_page': getPage,
  'yob_storefront.api.cms.get_public_page': getPublicPage,
  'yob_storefront.api.cms.get_route_content': getRouteContent,
};
