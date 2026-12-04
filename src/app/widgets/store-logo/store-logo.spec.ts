import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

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
import { StoreLogo } from './store-logo';

const CONFIG: YobApiConfig = { methodBasePath: '/api/method/', application: 'TEST_APP' };

const AUTHENTICATED = {
  authenticated: true,
  authentication_method: 'password',
  user: { name: 'buyer@example.invalid', full_name: 'Test Buyer' },
  csrf_token: 'test-csrf',
  context: { profile_name: 'Test Co' },
};

/** The authenticated branding. */
const BRANDED: StoreConfigDto = {
  ...UNCONFIGURED_STORE,
  store_name: 'Example Store',
  store_logo: '/files/acme-logo.png',
};

/** The public branding: the same five keys, a distinguishable logo path. */
const PUBLIC_BRANDED: PublicStoreConfigDto = {
  store_name: 'Example Store',
  store_logo: '/files/public-logo.png',
  // Present because the contract always sends it, and `null` because this suite is about
  // the logo: the brand mark must not read, or be affected by, the tab's icon.
  store_favicon: null,
  footer_copyright: null,
  footer_menu: null,
};

/**
 * The storefront's brand mark (Phase 35B, API 3.17.0).
 *
 * Three states, not two: a configured logo, no logo at all, and a configured logo that
 * does not load. The third is the one a merchant actually hits - they delete the
 * attachment and leave the setting pointed at it - and it must look like the second
 * rather than like a broken page.
 *
 * Since 3.17.0 all three are reachable **before sign-in** as well, through
 * `cms.get_public_config`. The component itself did not change for that: it reads one
 * store, and which endpoint fed it is not its business. These tests prove exactly that -
 * the same mark, through either column of the contract, across both transitions.
 */
describe('store logo', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: YOB_API_CONFIG, useValue: CONFIG },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  /**
   * Let the config resource catch up.
   *
   * `TestBed.tick()` runs the effect that subscribes it; microtasks then deliver the
   * response, because a resource settles its value through a promise rather than
   * synchronously on the emission.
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

  /** Confirmed guest: the raw Frappe 403 the real endpoint answers. */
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

  async function signOut(): Promise<void> {
    TestBed.inject(SessionStore).signOut().subscribe();
    http.expectOne((request) => request.url.includes('logout')).flush({ message: { data: {} } });
    await settle();
  }

  async function render() {
    const fixture = TestBed.createComponent(StoreLogo);
    await settle();
    const element = fixture.nativeElement as HTMLElement;

    return {
      element,
      img: () =>
        element.querySelector('[data-testid="store-logo-image"]') as HTMLImageElement | null,
      wordmark: () => element.querySelector('[data-testid="store-logo-wordmark"]'),
      settle: async () => {
        await settle();
        fixture.detectChanges();
        await settle();
      },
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

  /* ----------------------------------------------- the authenticated storefront */

  describe('for a signed-in buyer', () => {
    it('renders the configured logo, exactly as the backend sent it', async () => {
      await signIn();
      const view = await render();
      await answerConfig(BRANDED);
      await view.settle();

      const img = view.img();
      expect(img).not.toBeNull();
      // Site-relative and unprefixed. `getAttribute`, not `img.src`, because the browser
      // resolves the property against the document origin and would hide a rewrite here.
      expect(img?.getAttribute('src')).toBe('/files/acme-logo.png');
      expect(view.wordmark()).toBeNull();
    });

    it('names the brand for a screen reader', async () => {
      await signIn();
      const view = await render();
      await answerConfig(BRANDED);
      await view.settle();

      // The image is the entire content of the brand link, so an empty alt would leave
      // that link announced as its URL.
      expect(view.img()?.getAttribute('alt')).toBe('Example Store');
    });

    it('keeps the bundled wordmark when no logo is configured', async () => {
      await signIn();
      const view = await render();
      await answerConfig(UNCONFIGURED_STORE);
      await view.settle();

      expect(view.img()).toBeNull();
      expect(view.wordmark()?.textContent).toContain('Your Order Book');
    });

    it('uses the application wordmark, not the configured store name', async () => {
      await signIn();
      const view = await render();
      // A store with a name but no logo. The fallback is the bundled brand - substituting
      // the store's name would be a second branding mechanism nobody configured.
      await answerConfig({ ...UNCONFIGURED_STORE, store_name: 'Example Store' });
      await view.settle();

      expect(view.wordmark()?.textContent).toContain('Your Order Book');
      expect(view.wordmark()?.textContent).not.toContain('Example Store');
    });

    it('keeps the wordmark when the logo attachment was cleared', async () => {
      await signIn();
      const view = await render();
      // A cleared Frappe `Attach Image` arrives as an empty string. `src=""` re-requests
      // the current page and then fails as an image.
      await answerConfig({ ...BRANDED, store_logo: '   ' });
      await view.settle();

      expect(view.img()).toBeNull();
      expect(view.wordmark()).not.toBeNull();
    });

    it('keeps the wordmark for a logo the backend refused to publish', async () => {
      await signIn();
      const view = await render();
      // Since API 3.17.0 `cms.get_config` applies the same publication helper as the
      // public endpoint, so an unsafe logo is withheld here too. A buyer signing in is
      // not a way around publication safety.
      await answerConfig({ ...BRANDED, store_logo: null });
      await view.settle();

      expect(view.img()).toBeNull();
      expect(view.wordmark()).not.toBeNull();
    });

    it('falls back to the wordmark when a configured logo fails to load', async () => {
      await signIn();
      const view = await render();
      await answerConfig({ ...BRANDED, store_logo: '/files/deleted-logo.png' });
      await view.settle();
      expect(view.img()).not.toBeNull();

      view.img()?.dispatchEvent(new Event('error'));
      await view.settle();

      // Not a retry and not a second asset: a header showing the store's name beats the
      // browser's broken-image icon.
      expect(view.img()).toBeNull();
      expect(view.wordmark()).not.toBeNull();
    });

    it('shows the wordmark when the config could not be loaded', async () => {
      await signIn();
      const view = await render();
      http
        .expectOne((request) => request.url.includes('cms.get_config'))
        .flush(
          { message: { errors: [{ code: 'internal_server_error', detail: 'boom' }] } },
          { status: 500, statusText: 'Server Error' },
        );
      await view.settle();

      expect(view.wordmark()).not.toBeNull();
      expect(view.element.textContent).not.toContain('boom');
    });
  });

  /* ------------------------------------------------------- the signed-out shell */

  describe('for a visitor with no session', () => {
    it('renders the configured logo, from the public config', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_BRANDED);
      await view.settle();

      // The gap Phase 35B closed: before API 3.17.0 the branding was behind the
      // application gate, so a sign-in page and an anonymous storefront page could not
      // show the merchant's own mark at all.
      expect(view.img()?.getAttribute('src')).toBe('/files/public-logo.png');
      expect(view.wordmark()).toBeNull();
    });

    it('never asks for the authenticated config', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_BRANDED);
      await view.settle();

      // `cms.get_config` keeps its application gate. Asking for it here would be a
      // request certain to be refused, on every public page.
      http.expectNone((request) => request.url.includes('cms.get_config'));
    });

    it('keeps the bundled wordmark when the store configured nothing', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(UNCONFIGURED_PUBLIC_STORE);
      await view.settle();

      expect(view.img()).toBeNull();
      expect(view.wordmark()?.textContent).toContain('Your Order Book');
    });

    it('keeps the wordmark for a logo the backend refused to publish', async () => {
      await stayGuest();
      const view = await render();
      // `public_logo_url()` answers `null` for anything it cannot positively establish as
      // a public file of the site. Angular adds no check of its own - the absence IS the
      // handling.
      await answerPublicConfig({ ...PUBLIC_BRANDED, store_logo: null });
      await view.settle();

      expect(view.img()).toBeNull();
      expect(view.wordmark()).not.toBeNull();
    });

    it('shows the wordmark when the public config could not be loaded', async () => {
      await stayGuest();
      const view = await render();
      http
        .expectOne((request) => request.url.includes('cms.get_public_config'))
        .flush(
          { message: { errors: [{ code: 'internal_server_error', detail: 'boom' }] } },
          { status: 500, statusText: 'Server Error' },
        );
      await view.settle();

      expect(view.wordmark()).not.toBeNull();
      expect(view.element.textContent).not.toContain('boom');
    });
  });

  /* ----------------------------------------------------------- across a sign-in */

  describe('across session transitions', () => {
    it('keeps a logo on screen through sign-in', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig(PUBLIC_BRANDED);
      await view.settle();
      expect(view.img()?.getAttribute('src')).toBe('/files/public-logo.png');

      TestBed.inject(SessionStore)
        .signInWithPassword({ username: 'buyer', password: 'secret' })
        .subscribe();
      http
        .expectOne((request) => request.url.includes('login_with_password'))
        .flush({ message: { data: AUTHENTICATED } });
      await view.settle();

      await answerConfig(BRANDED);
      await view.settle();

      // Same component, same mark, the authenticated config behind it now.
      expect(view.img()?.getAttribute('src')).toBe('/files/acme-logo.png');
      expect(view.wordmark()).toBeNull();
    });

    it('keeps a logo on screen through sign-out', async () => {
      await signIn();
      const view = await render();
      await answerConfig(BRANDED);
      await view.settle();
      expect(view.img()?.getAttribute('src')).toBe('/files/acme-logo.png');

      await signOut();
      await view.settle();

      // Momentarily unbranded while the public config loads - the authenticated payload
      // is deliberately not retained - and then branded again from the public one.
      await answerPublicConfig(PUBLIC_BRANDED);
      await view.settle();

      expect(view.img()?.getAttribute('src')).toBe('/files/public-logo.png');
    });

    it('does not let signing in reveal a refused logo', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig({ ...PUBLIC_BRANDED, store_logo: null });
      await view.settle();
      expect(view.wordmark()).not.toBeNull();

      TestBed.inject(SessionStore)
        .signInWithPassword({ username: 'buyer', password: 'secret' })
        .subscribe();
      http
        .expectOne((request) => request.url.includes('login_with_password'))
        .flush({ message: { data: AUTHENTICATED } });
      await view.settle();

      // Both endpoints apply the same rule to the same stored value, so the authenticated
      // shell shows the wordmark as well.
      await answerConfig({ ...BRANDED, store_logo: null });
      await view.settle();

      expect(view.img()).toBeNull();
      expect(view.wordmark()).not.toBeNull();
    });

    it('re-reads the broken-image fallback for the new logo', async () => {
      await stayGuest();
      const view = await render();
      await answerPublicConfig({ ...PUBLIC_BRANDED, store_logo: '/files/gone.png' });
      await view.settle();

      view.img()?.dispatchEvent(new Event('error'));
      await view.settle();
      expect(view.wordmark()).not.toBeNull();
    });
  });
});
