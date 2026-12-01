import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { clearMockRequestLog, mockRequestLog } from '../../../mock-api/core/mock-request-log';
import { MockServerSession } from '../../../mock-api/core/mock-server-session';
import { mockApiInterceptor } from '../../../mock-api/mock-api.interceptor';
import { routes } from '../../app.routes';
import { yobCsrfInterceptor } from '../../foundation/network/csrf.interceptor';
import { YOB_API_CONFIG, type YobApiConfig } from '../../foundation/network/yob-api.config';
import { SessionStore } from '../../foundation/session/session.store';
import { answerRouteContent } from './route-content.testing';

const CONFIG: YobApiConfig = { methodBasePath: '/api/method/', application: 'TEST_APP' };

/**
 * Merchant pages, through the real route tree and the mock backend (Phase 25E).
 *
 * The page is one request: `cms.get_page(slug)`. Everything on screen - including the
 * Product Grid's prices - arrives with it, so these tests assert both what is rendered
 * and, just as importantly, what is **not** requested.
 */
describe('storefront page', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideHttpClient(withInterceptors([yobCsrfInterceptor, mockApiInterceptor])),
        provideHttpClientTesting(),
        { provide: YOB_API_CONFIG, useValue: CONFIG },
      ],
    });
    http = TestBed.inject(HttpTestingController);

    TestBed.inject(MockServerSession).signIn('TEST_APP', 'password');
    TestBed.inject(SessionStore).restore().subscribe();
  });

  afterEach(() => {
    // Every content-bearing route asks for its merchant content on render.
    // Answering it keeps `verify()` meaningful for the requests these tests
    // are about - an unmatched one still fails.
    answerRouteContent(http);
    http.verify();
  });

  async function open(url: string) {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await settle(harness);

    const root = () => harness.fixture.nativeElement as HTMLElement;
    return {
      harness,
      root,
      settle: () => settle(harness),
      goTo: async (next: string) => {
        await harness.navigateByUrl(next);
        await settle(harness);
      },
      text: () => (root().textContent ?? '').replace(/\s+/g, ' ').trim(),
      testId: (id: string) => root().querySelector(`[data-testid="${id}"]`),
      all: (id: string) => Array.from(root().querySelectorAll(`[data-testid="${id}"]`)),
    };
  }

  async function settle(harness: RouterTestingHarness): Promise<void> {
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
    }
    harness.fixture.detectChanges();
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
  }

  describe('the route', () => {
    it('exists at /pages/:slug and asks for that slug', async () => {
      const view = await open('/pages/about-us');

      expect(view.testId('storefront-page')?.getAttribute('data-slug')).toBe('about-us');
      expect(view.testId('page-title')?.textContent).toContain('About Us');
    });

    it('is the route navigation builds for a storefront_page destination', async () => {
      // Phase 25D generates `/pages/<target>` because the backend stores no route. This
      // is the other half of that agreement: the route it generates resolves here.
      const view = await open('/catalog');
      const link = view
        .all('nav-link')
        .find((node) => node.getAttribute('data-label') === 'About Us');

      expect(link?.getAttribute('href')).toBe('/pages/about-us');

      await view.goTo(link?.getAttribute('href') ?? '');
      expect(view.testId('page-title')?.textContent).toContain('About Us');
    });

    it('replaces the page when the slug changes', async () => {
      const view = await open('/pages/about-us');
      expect(view.text()).toContain('Who we are');

      await view.goTo('/pages/support');

      // Not merged into: the previous page's blocks are gone, not appended to.
      expect(view.testId('storefront-page')?.getAttribute('data-slug')).toBe('support');
      expect(view.text()).toContain('Contact us');
      expect(view.text()).not.toContain('Who we are');
      // Support copy, plus the Block it shares with Home under a different band.
      expect(view.all('page-block')).toHaveLength(2);
    });

    it('shows a safe not-found state for an unpublished or unknown page', async () => {
      const view = await open('/pages/no-such-page');

      expect(view.testId('page-not-found')).not.toBeNull();
      expect(view.testId('page-error')).toBeNull();
      // Nothing raw from the server reaches the buyer.
      expect(view.text()).not.toContain('page_not_found');
    });
  });

  describe('blocks', () => {
    it('renders every block type, in the backend order', async () => {
      const view = await open('/pages/about-us');

      expect(view.all('page-block').map((node) => node.getAttribute('data-block-type'))).toEqual([
        'image_banner',
        'rich_text',
        'banner_carousel',
        'product_grid',
        'promo_grid',
      ]);
    });

    it('skips a block type it does not know, and renders the rest', async () => {
      const view = await open('/pages/future');

      // Forward compatibility: a newer backend must not take an older client's page down.
      expect(view.testId('storefront-page')).not.toBeNull();
      expect(view.all('page-block')).toHaveLength(1);
      expect(view.testId('block-rich-text')).not.toBeNull();
      expect(view.text()).toContain('Still here');
    });
  });

  describe('what a page costs', () => {
    it('is one request, whatever the blocks contain', async () => {
      const view = await open('/pages/about-us');

      // The Product Grid's rows arrived with the page, already priced. A client that
      // interpreted blocks by fetching would show up here as pending requests.
      http.expectNone((r) => r.url.includes('get_item'));
      http.expectNone((r) => r.url.includes('get_items'));
      http.expectNone((r) => r.url.includes('resolve_variant'));
      http.expectNone((r) => r.url.includes('get_category'));
      expect(view.testId('block-product-grid')).not.toBeNull();
    });
  });

  describe('page metadata', () => {
    it('uses the page SEO fields for the document title and description', async () => {
      await open('/pages/about-us');

      expect(TestBed.inject(Title).getTitle()).toBe('About Your Order Book');
      expect(TestBed.inject(Meta).getTag("name='description'")?.content).toBe(
        'Who we are and what we stock.',
      );
    });

    it('does not leave the previous page metadata behind', async () => {
      const view = await open('/pages/about-us');
      expect(TestBed.inject(Meta).getTag("name='description'")).not.toBeNull();

      await view.goTo('/pages/support');

      // `support` has no description of its own; the stale one must go rather than
      // describe a page the buyer has left.
      expect(TestBed.inject(Title).getTitle()).toBe('Support');
      expect(TestBed.inject(Meta).getTag("name='description'")).toBeNull();
    });

    it('falls back to the page title when there is no meta title', async () => {
      await open('/pages/support');

      expect(TestBed.inject(Title).getTitle()).toBe('Support');
    });
  });
});

/**
 * The same `/pages/:slug`, for a visitor with no session (Phase 35B).
 *
 * Its own suite because the whole point is the absence of a session: `canMatch` sends an
 * anonymous visitor to the public branch and a signed-in buyer to the secure one, so the
 * two readings of one URL cannot be exercised from a single signed-in harness.
 *
 * What these defend is the pair of claims the feature rests on. A visitor can read a
 * legal page at all - which was impossible before this phase, because the only page
 * endpoint required a Customer. And the authenticated reading is **unchanged**: same
 * endpoint, same shell, same customer-scoped blocks.
 */
describe('public storefront page', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideHttpClient(withInterceptors([yobCsrfInterceptor, mockApiInterceptor])),
        provideHttpClientTesting(),
        { provide: YOB_API_CONFIG, useValue: CONFIG },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    clearMockRequestLog();

    // Deliberately no sign-in. `get_session_context` answers the raw 403 the real
    // endpoint answers, which the session store reads as guest.
    TestBed.inject(SessionStore).restore().subscribe();
  });

  afterEach(() => {
    answerRouteContent(http);
    http.verify();
  });

  async function open(url: string) {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
    }
    harness.fixture.detectChanges();
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();

    const root = () => harness.fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 8; i++) {
        await Promise.resolve();
      }
      harness.fixture.detectChanges();
      await harness.fixture.whenStable();
      harness.fixture.detectChanges();
    };

    return {
      root,
      settle,
      goTo: async (next: string) => {
        await harness.navigateByUrl(next);
        await settle();
      },
      text: () => (root().textContent ?? '').replace(/\s+/g, ' ').trim(),
      testId: (id: string) => root().querySelector(`[data-testid="${id}"]`),
      all: (id: string) => Array.from(root().querySelectorAll(`[data-testid="${id}"]`)),
    };
  }

  function pageCalls(): readonly string[] {
    return mockRequestLog()
      .map((record) => record.rpcMethod)
      .filter(
        (method) => method.includes('cms.get_page') || method.includes('cms.get_public_page'),
      );
  }

  it('is readable without signing in', async () => {
    const view = await open('/pages/privacy-policy');

    expect(TestBed.inject(SessionStore).isAuthenticated()).toBe(false);
    expect(view.testId('storefront-page')?.getAttribute('data-slug')).toBe('privacy-policy');
    expect(view.testId('page-title')?.textContent).toContain('Privacy Policy');
    // Not a redirect to sign-in, and not the session-unavailable page.
    expect(view.testId('login-form')).toBeNull();
  });

  it('reads the public endpoint and never the customer-scoped one', async () => {
    await open('/pages/privacy-policy');

    // The security claim, asserted on the wire. `cms.get_page` needs a Customer and
    // would answer 403 here; reaching for it would turn a readable privacy policy into
    // an error page.
    expect(pageCalls()).toEqual(['yob_storefront.api.cms.get_public_page']);
  });

  it('renders its blocks through the existing renderer', async () => {
    const view = await open('/pages/privacy-policy');

    // Not a second renderer: the same `page-block` elements, with the same block-type
    // attribute every other page and route slot uses.
    const blocks = view.all('page-block');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.getAttribute('data-block-type')).toBe('rich_text');
    expect(view.text()).toContain('How we handle your data');
  });

  it('shows the customer-scoped blocks the backend withheld, and no placeholder for them', async () => {
    const view = await open('/pages/privacy-policy');

    // The page holds a Product Grid. The backend drops it before projecting, and Angular
    // does not re-apply that filter or explain the gap - a visitor simply sees the page
    // without it.
    expect(
      view.all('page-block').map((node) => node.getAttribute('data-block-type')),
    ).not.toContain('product_grid');
    expect(view.testId('item-card')).toBeNull();
    expect(view.text()).not.toContain('Recommended while you read');
  });

  it('serves any merchant page, not a hardcoded list of legal ones', async () => {
    const view = await open('/pages/terms-and-conditions');

    expect(view.testId('page-title')?.textContent).toContain('Terms & Conditions');
    expect(view.text()).toContain('Terms of trade');
  });

  it('answers an unknown or unpublished slug with the ordinary not-found state', async () => {
    const view = await open('/pages/no-such-page');

    // One answer for both, so nothing here can reveal that a draft exists.
    expect(view.testId('page-not-found')).not.toBeNull();
    expect(view.testId('page-error')).toBeNull();
    expect(view.text()).not.toContain('page_not_found');
  });

  it('applies the page SEO fields exactly as the authenticated page does', async () => {
    await open('/pages/privacy-policy');

    // Reused, not reinvented: there is no second SEO path for public pages.
    expect(TestBed.inject(Title).getTitle()).toBe('Privacy Policy | Example Store');
    expect(TestBed.inject(Meta).getTag("name='description'")?.content).toBe(
      'How we handle your data.',
    );
  });

  it('renders inside the public shell', async () => {
    const view = await open('/pages/privacy-policy');

    expect(view.testId('public-shell')).not.toBeNull();
    expect(view.testId('secure-shell')).toBeNull();
  });

  it('does not introduce a root slug route', async () => {
    // `/privacy-policy` is not a page route. A root catch-all would compete with every
    // current and future storefront path, and the explicit `/pages/` namespace is what
    // makes a reserved-word list unnecessary.
    const view = await open('/privacy-policy');

    expect(view.testId('storefront-page')).toBeNull();
    expect(view.root().textContent).toContain('Page not found');
    expect(pageCalls()).toEqual([]);
  });

  it('reads the public config and public menu, and neither authenticated one', async () => {
    const view = await open('/pages/privacy-policy');

    // API 3.17.0 closed the gap this suite used to record as a limitation: a visitor's
    // shell now has branding of its own. It reads the public column of the contract and
    // nothing from the authenticated one, both of which would be refused.
    const cms = mockRequestLog()
      .map((record) => record.rpcMethod)
      .filter((method) => method.includes('.cms.'));

    expect(cms).toContain('yob_storefront.api.cms.get_public_config');
    expect(cms).not.toContain('yob_storefront.api.cms.get_config');
    expect(cms).not.toContain('yob_storefront.api.cms.get_menu');

    // And the merchant's own footer is on screen, on a page nobody signed in to read.
    expect(view.testId('storefront-footer')).not.toBeNull();
    expect(view.testId('footer-copyright')).not.toBeNull();
  });

  it('asks the public menu endpoint only for the designated footer key', async () => {
    await open('/pages/privacy-policy');

    // `get_public_menu` authorises only the menu the merchant put in the public shell.
    // Asking it for `main` would be refused, and asking at all would be a client
    // reaching for navigation it is not entitled to.
    const keys = mockRequestLog()
      .filter((record) => record.rpcMethod.includes('cms.get_public_menu'))
      .map((record) => record.params['menu_key']);

    expect(keys).toEqual(['footer']);
  });

  it('asks for the config once across a journey between public pages', async () => {
    const view = await open('/pages/privacy-policy');
    await view.goTo('/pages/terms-and-conditions');
    await view.goTo('/pages/privacy-policy');

    // Branding is customer-independent and the session did not change, so navigation
    // must not re-ask. Three page loads, one config.
    const configCalls = mockRequestLog().filter((record) =>
      record.rpcMethod.includes('cms.get_public_config'),
    );
    expect(configCalls).toHaveLength(1);
  });
});

/**
 * The authenticated reading of the same URL, unchanged by Phase 35B.
 *
 * Deliberately a separate suite from the public one so the contrast is explicit: one URL,
 * two endpoints, and the signed-in buyer still gets the Product Grid that is priced for
 * them.
 */
describe('storefront page for a signed-in buyer', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideHttpClient(withInterceptors([yobCsrfInterceptor, mockApiInterceptor])),
        provideHttpClientTesting(),
        { provide: YOB_API_CONFIG, useValue: CONFIG },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    clearMockRequestLog();

    TestBed.inject(MockServerSession).signIn('TEST_APP', 'password');
    TestBed.inject(SessionStore).restore().subscribe();
  });

  afterEach(() => {
    answerRouteContent(http);
    http.verify();
  });

  it('keeps the customer-scoped endpoint, the secure shell and the customer blocks', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/pages/privacy-policy');
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
    }
    harness.fixture.detectChanges();
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();

    const root = harness.fixture.nativeElement as HTMLElement;

    expect(root.querySelector('[data-testid="secure-shell"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="public-shell"]')).toBeNull();

    const blocks = Array.from(root.querySelectorAll('[data-testid="page-block"]')).map((node) =>
      node.getAttribute('data-block-type'),
    );
    expect(blocks).toEqual(['rich_text', 'product_grid']);

    const methods = mockRequestLog().map((record) => record.rpcMethod);
    expect(methods).toContain('yob_storefront.api.cms.get_page');
    expect(methods).not.toContain('yob_storefront.api.cms.get_public_page');
  });
});
