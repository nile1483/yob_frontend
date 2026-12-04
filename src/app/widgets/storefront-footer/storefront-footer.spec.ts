import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';

import type { MenuDto } from '../../domains/content/contracts/cms.types';
import type {
  PublicStoreConfigDto,
  StoreConfigDto,
} from '../../domains/content/contracts/store-config.types';
import {
  UNCONFIGURED_PUBLIC_STORE,
  UNCONFIGURED_STORE,
} from '../../domains/content/store-config.testing';
import { YOB_API_CONFIG, type YobApiConfig } from '../../foundation/network/yob-api.config';
import { SessionStore } from '../../foundation/session/session.store';
import { StorefrontFooter } from './storefront-footer';

const CONFIG: YobApiConfig = { methodBasePath: '/api/method/', application: 'TEST_APP' };

const AUTHENTICATED = {
  authenticated: true,
  authentication_method: 'password',
  user: { name: 'buyer@example.invalid', full_name: 'Test Buyer' },
  csrf_token: 'test-csrf',
  context: { profile_name: 'Test Co' },
};

const CONFIGURED: StoreConfigDto = {
  ...UNCONFIGURED_STORE,
  footer_copyright: '© {year} Example Trading Co. All rights reserved.',
  footer_menu: 'footer',
};

/**
 * The footer menu as the backend publishes it: a nested tree, in the merchant's order.
 *
 * Deliberately awkward. A group with a child, an item whose destination went away, and an
 * order that is not alphabetical - so a renderer that flattened, sorted or drew children
 * is caught rather than merely untested.
 */
/** The public branding: the same five keys the authenticated config also carries. */
const PUBLIC_CONFIGURED: PublicStoreConfigDto = {
  store_name: 'Example Store',
  store_logo: null,
  // Always sent, and irrelevant here: the footer reads neither attachment.
  store_favicon: null,
  footer_copyright: '\u00a9 {year} Example Trading Co. All rights reserved.',
  footer_menu: 'footer',
};

const FOOTER_MENU: MenuDto = {
  key: 'footer',
  label: 'Footer Menu',
  items: [
    {
      label: 'Privacy Policy',
      type: 'storefront_page',
      destination: {
        type: 'storefront_page',
        target: 'privacy-policy',
        href: null,
        external: false,
        open_in_new_tab: false,
      },
      children: [],
    },
    {
      label: 'Terms & Conditions',
      type: 'storefront_page',
      destination: {
        type: 'storefront_page',
        target: 'terms-and-conditions',
        href: null,
        external: false,
        open_in_new_tab: false,
      },
      children: [],
    },
    {
      label: 'Contact Us',
      type: 'external_url',
      destination: {
        type: 'external_url',
        target: null,
        href: 'https://support.example.invalid/contact',
        external: true,
        open_in_new_tab: true,
      },
      children: [],
    },
    {
      label: 'Legal',
      type: 'group',
      destination: null,
      children: [
        {
          label: 'Cookie Policy',
          type: 'storefront_page',
          destination: {
            type: 'storefront_page',
            target: 'cookie-policy',
            href: null,
            external: false,
            open_in_new_tab: false,
          },
          children: [],
        },
      ],
    },
    {
      label: 'Seasonal',
      type: 'storefront_page',
      // Published, but the target stopped being publishable. Rendered, not clickable.
      destination: null,
      children: [],
    },
  ],
};

/**
 * The shared storefront footer (Phase 35B).
 *
 * Four configurations the merchant can leave the store in - neither, copyright only, menu
 * only, both - and the presentation rules that are Angular's rather than the backend's:
 * top level, no dropdown, no children, no sorting.
 */
describe('storefront footer', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: YOB_API_CONFIG, useValue: CONFIG },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  /**
   * Settles on microtasks and an application tick rather than `whenStable()`.
   *
   * `whenStable()` waits for Angular's pending tasks, and a `rxResource` with an
   * unanswered `HttpTestingController` request is one - so it would wait for a response
   * the test has not flushed yet and time out. The tick runs the effect that subscribes
   * each resource; the microtasks deliver the response, because a resource settles its
   * value through a promise rather than synchronously on the emission.
   */
  async function settle(): Promise<void> {
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
    }
    TestBed.tick();
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
    }
  }

  async function signIn(): Promise<void> {
    TestBed.inject(SessionStore).restore().subscribe();
    http
      .expectOne((request) => request.url.includes('get_session_context'))
      .flush({ message: { data: AUTHENTICATED } });
    await settle();
  }

  /**
   * Confirmed guest: the raw Frappe 403 the real endpoint answers.
   *
   * The exact body matters - the transport layer reads `status` + `exc_type` to tell a
   * missing session from a business refusal, and only the former makes the session store
   * `guest`, which is what selects the public column of the contract.
   */
  async function stayGuest(): Promise<void> {
    TestBed.inject(SessionStore).restore().subscribe();
    http
      .expectOne((request) => request.url.includes('get_session_context'))
      .flush(
        {
          exception: 'frappe.exceptions.PermissionError: Not permitted',
          exc_type: 'PermissionError',
          _server_messages: '[{"message":"Not permitted"}]',
        },
        { status: 403, statusText: 'Forbidden' },
      );
    await settle();
  }

  async function flush(fixture: { detectChanges(): void }): Promise<void> {
    await settle();
    fixture.detectChanges();
    await settle();
  }

  async function render() {
    const fixture = TestBed.createComponent(StorefrontFooter);
    await flush(fixture);
    const element = fixture.nativeElement as HTMLElement;

    return {
      element,
      testId: (id: string) => element.querySelector(`[data-testid="${id}"]`),
      all: (id: string) => Array.from(element.querySelectorAll(`[data-testid="${id}"]`)),
      text: () => (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
      settle: () => flush(fixture),
    };
  }

  async function answerConfig(config: StoreConfigDto): Promise<void> {
    http
      .expectOne((request) => request.url.includes('cms.get_config'))
      .flush({ message: { data: config, notice: 'Store config loaded' } });
    await settle();
  }

  async function answerPublicConfig(config: PublicStoreConfigDto): Promise<void> {
    http
      .expectOne((request) => request.url.includes('cms.get_public_config'))
      .flush({ message: { data: config, notice: 'Public store config loaded' } });
    await settle();
  }

  async function answerFooterMenu(menu: MenuDto = FOOTER_MENU): Promise<void> {
    http
      .expectOne((request) => request.url.includes('cms.get_menu'))
      .flush({ message: { data: menu, notice: 'Menu loaded' } });
    await settle();
  }

  async function answerPublicFooterMenu(menu: MenuDto = FOOTER_MENU): Promise<void> {
    http
      .expectOne((request) => request.url.includes('cms.get_public_menu'))
      .flush({ message: { data: menu, notice: 'Menu loaded' } });
    await settle();
  }

  /* ------------------------------------------------------------- copyright */

  describe('the copyright line', () => {
    it('renders the configured text with {year} resolved', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      const year = String(new Date().getFullYear());
      expect(view.testId('footer-copyright')?.textContent).toContain(
        `© ${year} Example Trading Co. All rights reserved.`,
      );
      // The token itself must not survive into the page.
      expect(view.text()).not.toContain('{year}');
    });

    it('renders nothing at all when it is blank', async () => {
      await signIn();
      const view = await render();
      await answerConfig({ ...CONFIGURED, footer_copyright: null });
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      // Absent, not an empty paragraph: there is no default copyright line to invent.
      expect(view.testId('footer-copyright')).toBeNull();
    });

    it('treats the configured text as text, never as markup', async () => {
      await signIn();
      const view = await render();
      await answerConfig({
        ...CONFIGURED,
        footer_menu: null,
        footer_copyright: '<b>Acme</b> <img src=x onerror="globalThis.__yobFooterXss = true">',
      });
      await view.settle();

      const line = view.testId('footer-copyright');
      // Interpolated, so the angle brackets are characters rather than elements.
      expect(line?.textContent).toContain('<b>Acme</b>');
      expect(line?.querySelector('b')).toBeNull();
      expect(line?.querySelector('img')).toBeNull();
      expect((globalThis as Record<string, unknown>)['__yobFooterXss']).toBeUndefined();
    });
  });

  /* ------------------------------------------------------------ footer menu */

  describe('the footer menu', () => {
    it('asks the existing menu endpoint for the configured key', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();

      const request = http.expectOne((r) => r.url.includes('cms.get_menu'));
      // The same endpoint the header uses. There is no footer-specific menu API, and the
      // key is the one `get_config` published - not `main`, and not a docname.
      expect(request.request.method).toBe('GET');
      expect(request.request.params.get('menu_key')).toBe('footer');
      request.flush({ message: { data: FOOTER_MENU, notice: 'Menu loaded' } });
    });

    it('renders only the top-level items, in the merchant order', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      const labels = view.all('footer-menu-item').map((node) => node.getAttribute('data-label'));
      // The group is gone and its child was never drawn. Order is the merchant's, which
      // is deliberately not alphabetical.
      expect(labels).toEqual(['Privacy Policy', 'Terms & Conditions', 'Contact Us', 'Seasonal']);
      expect(view.text()).not.toContain('Cookie Policy');
      expect(view.text()).not.toContain('Legal');
    });

    it('offers no dropdown of any kind', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      // Not a collapsed dropdown - no trigger at all. A footer is read, not navigated
      // into.
      expect(view.element.querySelector('button')).toBeNull();
      expect(view.element.querySelector('[aria-expanded]')).toBeNull();
      expect(view.testId('nav-group')).toBeNull();
      expect(view.testId('nav-group-panel')).toBeNull();
    });

    it('builds /pages/:slug for a storefront page, whose href is always null', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      const hrefs = view.all('destination-link').map((node) => node.getAttribute('href'));
      // The backend stores no SPA route, so these are built on the client from `target`
      // alone - and nothing here hardcodes which slugs are legal pages.
      expect(hrefs).toContain('/pages/privacy-policy');
      expect(hrefs).toContain('/pages/terms-and-conditions');
    });

    it('keeps other destination types working', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      const external = view
        .all('destination-link')
        .find((node) => node.getAttribute('data-destination-type') === 'external_url');

      expect(external?.getAttribute('href')).toBe('https://support.example.invalid/contact');
      expect(external?.getAttribute('target')).toBe('_blank');
      expect(external?.getAttribute('rel')).toContain('noopener');
    });

    it('renders an unpublishable destination without making it clickable', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      const seasonal = view
        .all('footer-menu-item')
        .find((node) => node.getAttribute('data-label') === 'Seasonal');

      expect(seasonal?.querySelector('[data-testid="destination-inert"]')).not.toBeNull();
      expect(seasonal?.querySelector('a')).toBeNull();
    });

    it('asks for no menu at all when none is configured', async () => {
      await signIn();
      const view = await render();
      await answerConfig({ ...CONFIGURED, footer_menu: null });
      await view.settle();

      // Not a request that 404s: no request. A store without a footer menu pays nothing
      // for the feature.
      http.expectNone((request) => request.url.includes('cms.get_menu'));
      expect(view.testId('footer-menu')).toBeNull();
    });

    it('renders no footer menu when the configured one has been retired', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();
      http
        .expectOne((request) => request.url.includes('cms.get_menu'))
        .flush(
          { message: { errors: [{ code: 'menu_not_found', detail: 'never rendered' }] } },
          { status: 404, statusText: 'Not Found' },
        );
      await view.settle();

      // `menu_not_found` is how a merchant switches the footer menu off while leaving the
      // setting pointed at it, so it is an ordinary state rather than an error.
      expect(view.testId('footer-menu')).toBeNull();
      expect(view.text()).not.toContain('never rendered');
      expect(view.text()).not.toContain('menu_not_found');
      // The copyright beside it is unaffected.
      expect(view.testId('footer-copyright')).not.toBeNull();
    });
  });

  /* ----------------------------------------------------------- empty states */

  describe('what an unconfigured store looks like', () => {
    it('renders no element when neither is configured', async () => {
      await signIn();
      const view = await render();
      await answerConfig(UNCONFIGURED_STORE);
      await view.settle();

      // Not an empty container and not a spacer. The shell's footer must be byte for byte
      // the one it had before this component existed.
      expect(view.testId('storefront-footer')).toBeNull();
      expect(view.element.children).toHaveLength(0);
    });

    it('renders the copyright alone, with no empty menu row', async () => {
      await signIn();
      const view = await render();
      await answerConfig({ ...CONFIGURED, footer_menu: null });
      await view.settle();

      expect(view.testId('storefront-footer')).not.toBeNull();
      expect(view.testId('footer-copyright')).not.toBeNull();
      expect(view.testId('footer-menu')).toBeNull();
    });

    it('renders the menu alone, with no empty copyright line', async () => {
      await signIn();
      const view = await render();
      await answerConfig({ ...CONFIGURED, footer_copyright: null });
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      expect(view.testId('footer-menu')).not.toBeNull();
      expect(view.testId('footer-copyright')).toBeNull();
    });

    it('renders nothing while the session is still unresolved', async () => {
      // No `restore()` yet, so no column of the contract has been chosen. The footer asks
      // for nothing and draws nothing rather than guessing.
      const view = await render();
      await view.settle();

      http.expectNone((request) => request.url.includes('config'));
      http.expectNone((request) => request.url.includes('cms.get_menu'));
      http.expectNone((request) => request.url.includes('cms.get_public_menu'));
      expect(view.testId('storefront-footer')).toBeNull();
    });
  });

  /* ------------------------------------------------------- the signed-out shell */

  /**
   * The same footer, for a visitor (Phase 35B, API 3.17.0).
   *
   * One component and one renderer: only the endpoints differ, and the audience comes
   * from the config store rather than being re-derived here, so the menu endpoint can
   * never disagree with the config the key arrived from.
   */
  describe('for a visitor with no session', () => {
    it('reads the public menu endpoint with the configured key', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_CONFIGURED);
      await view.settle();

      const request = http.expectOne((r) => r.url.includes('cms.get_public_menu'));
      expect(request.request.method).toBe('GET');
      expect(request.request.params.get('menu_key')).toBe('footer');
      request.flush({ message: { data: FOOTER_MENU, notice: 'Menu loaded' } });
      await view.settle();

      expect(view.testId('footer-menu')).not.toBeNull();
    });

    it('never asks for the authenticated config or the authenticated menu', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_CONFIGURED);
      await view.settle();
      await answerPublicFooterMenu();
      await view.settle();

      // Both keep their application gate. Asking for either here would be a request
      // certain to be refused, on every public page.
      http.expectNone((request) => request.url.includes('cms.get_config'));
      http.expectNone((request) => request.url.includes('cms.get_menu'));
    });

    it('never asks for the header menu, which is not public', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_CONFIGURED);
      await view.settle();

      // `get_public_menu` authorises only the designated footer menu, and this component
      // only ever passes `footer_menu`. The merchant's category navigation stays behind
      // the gate - which is why the backend did not simply open `get_menu`.
      const keys = http
        .match((request) => request.url.includes('menu'))
        .map((request) => request.request.params.get('menu_key'));

      expect(keys).toEqual(['footer']);
      expect(keys).not.toContain('main');
    });

    it('renders the configured links and the copyright', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_CONFIGURED);
      await view.settle();
      await answerPublicFooterMenu();
      await view.settle();

      const labels = view.all('footer-menu-item').map((node) => node.getAttribute('data-label'));
      expect(labels).toEqual(['Privacy Policy', 'Terms & Conditions', 'Contact Us', 'Seasonal']);

      const hrefs = view.all('destination-link').map((node) => node.getAttribute('href'));
      expect(hrefs).toContain('/pages/privacy-policy');
      expect(hrefs).toContain('/pages/terms-and-conditions');

      const year = String(new Date().getFullYear());
      expect(view.testId('footer-copyright')?.textContent).toContain(year);
      expect(view.text()).not.toContain('{year}');
    });

    it('applies the same presentation rules', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_CONFIGURED);
      await view.settle();
      await answerPublicFooterMenu();
      await view.settle();

      // Top level only, no dropdown, no children - the rules are the renderer's, so they
      // cannot differ between the two shells.
      expect(view.text()).not.toContain('Cookie Policy');
      expect(view.text()).not.toContain('Legal');
      expect(view.element.querySelector('button')).toBeNull();
      expect(view.element.querySelector('[aria-expanded]')).toBeNull();
    });

    it('asks for no menu when the store configured none', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig({ ...PUBLIC_CONFIGURED, footer_menu: null });
      await view.settle();

      http.expectNone((request) => request.url.includes('cms.get_public_menu'));
      expect(view.testId('footer-menu')).toBeNull();
    });

    it('renders no footer menu when the key is not public', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_CONFIGURED);
      await view.settle();
      http
        .expectOne((request) => request.url.includes('cms.get_public_menu'))
        .flush(
          { message: { errors: [{ code: 'menu_not_found', detail: 'never rendered' }] } },
          { status: 404, statusText: 'Not Found' },
        );
      await view.settle();

      // Not public, disabled and unknown are one answer by design, so this is the same
      // quiet absence a retired menu produces.
      expect(view.testId('footer-menu')).toBeNull();
      expect(view.text()).not.toContain('never rendered');
      expect(view.text()).not.toContain('menu_not_found');
      expect(view.testId('footer-copyright')).not.toBeNull();
    });

    it('renders nothing at all for an unconfigured store', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(UNCONFIGURED_PUBLIC_STORE);
      await view.settle();

      expect(view.testId('storefront-footer')).toBeNull();
      expect(view.element.children).toHaveLength(0);
    });
  });

  /* --------------------------------------------------------- across a transition */

  describe('across session transitions', () => {
    it('switches to the authenticated menu endpoint on sign-in', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_CONFIGURED);
      await view.settle();
      await answerPublicFooterMenu();
      await view.settle();
      expect(view.testId('footer-menu')).not.toBeNull();

      TestBed.inject(SessionStore)
        .signInWithPassword({ username: 'buyer', password: 'secret' })
        .subscribe();
      http
        .expectOne((request) => request.url.includes('login_with_password'))
        .flush({ message: { data: AUTHENTICATED } });
      await view.settle();

      await answerConfig(CONFIGURED);
      await view.settle();

      // The buyer's shell reads the authenticated menu now, and the public one is not
      // asked again.
      await answerFooterMenu();
      await view.settle();
      http.expectNone((request) => request.url.includes('cms.get_public_menu'));
      expect(view.testId('footer-menu')).not.toBeNull();
    });

    it('switches back to the public menu endpoint on sign-out', async () => {
      await signIn();
      const view = await render();
      await answerConfig(CONFIGURED);
      await view.settle();
      await answerFooterMenu();
      await view.settle();

      TestBed.inject(SessionStore).signOut().subscribe();
      http.expectOne((request) => request.url.includes('logout')).flush({ message: { data: {} } });
      await view.settle();

      // The authenticated menu is gone with its config, and the visitor's shell asks the
      // public pair.
      await answerPublicConfig(PUBLIC_CONFIGURED);
      await view.settle();
      await answerPublicFooterMenu();
      await view.settle();

      expect(view.testId('footer-menu')).not.toBeNull();
      expect(view.testId('footer-copyright')).not.toBeNull();
    });
  });
});
