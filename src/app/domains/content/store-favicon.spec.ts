import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { YOB_API_CONFIG, type YobApiConfig } from '../../foundation/network/yob-api.config';
import { SessionStore } from '../../foundation/session/session.store';
import type { PublicStoreConfigDto, StoreConfigDto } from './contracts/store-config.types';
import { FAVICON_PROBE, StoreFavicon, faviconType, type FaviconProbe } from './state/store-favicon';

const CONFIG: YobApiConfig = { methodBasePath: '/api/method/', application: 'TEST_APP' };

const AUTHENTICATED = {
  authenticated: true,
  authentication_method: 'password',
  user: { name: 'buyer@example.invalid', full_name: 'Test Buyer' },
  csrf_token: 'test-csrf',
  context: { profile_name: 'Test Co' },
};

/** What `index.html` ships, and what every fallback here must come back to. */
const BUNDLED_HREF = 'favicon.ico';
const BUNDLED_TYPE = 'image/x-icon';

const PUBLIC_CONFIGURED: PublicStoreConfigDto = {
  store_name: 'Example Store (public)',
  store_logo: '/files/public-logo.png',
  store_favicon: '/files/public-favicon.png',
  footer_copyright: '© {year} Example Trading Co.',
  footer_menu: 'footer',
};

const CONFIGURED: StoreConfigDto = {
  company: 'Example Trading Co',
  store_name: 'Example Store',
  store_domain: 'storefront.example',
  store_logo: '/files/logo.png',
  store_favicon: '/files/favicon.svg',
  default_warehouse: null,
  default_currency: 'INR',
  default_price_list: 'Standard Selling',
  footer_copyright: '© {year} Example Trading Co.',
  footer_menu: 'footer',
  allow_guest_purchase: 0,
  allowed_payment_modes: [],
};

/**
 * The browser tab's icon (Phase 37B, API 3.19.0).
 *
 * `<link rel="icon">` fires neither `load` nor `error`, so the applier has to ask an
 * `Image` whether a configured path is real **before** pointing the tab at it. That probe
 * is injected here, which is what makes all three of its outcomes - loads, fails, still
 * pending - assertable rather than a race.
 *
 * Driven end to end through the real session store and `YobApiClient` against
 * `HttpTestingController`, so a transition is a real sign-in or sign-out and not a signal
 * poked by hand.
 */
describe('the store favicon', () => {
  describe('faviconType', () => {
    it('maps the three documented formats', () => {
      expect(faviconType('/files/icon.ico')).toBe('image/x-icon');
      expect(faviconType('/files/icon.png')).toBe('image/png');
      expect(faviconType('/files/icon.svg')).toBe('image/svg+xml');
    });

    it('ignores case and a cache-busting query', () => {
      expect(faviconType('/files/ICON.PNG')).toBe('image/png');
      expect(faviconType('/files/icon.svg?v=2')).toBe('image/svg+xml');
      expect(faviconType('/files/icon.ico#x')).toBe('image/x-icon');
    });

    it('answers null for anything it does not recognise', () => {
      // The attribute is then removed rather than guessed: some browsers trust a `type`
      // hint over the bytes and skip an icon whose hint disagrees.
      expect(faviconType('/files/icon.webp')).toBeNull();
      expect(faviconType('/files/icon')).toBeNull();
      expect(faviconType('')).toBeNull();
    });
  });

  describe('the applier', () => {
    let http: HttpTestingController;
    let session: SessionStore;
    let link: HTMLLinkElement | null;

    /** Every URL the probe was asked about, in order. */
    let probed: string[];
    /** Resolvers for probes held open, when `holdProbes` is true. */
    let pending: ((loadable: boolean) => void)[];
    let holdProbes: boolean;
    let loadable: boolean;

    const probe: FaviconProbe = (url) => {
      probed.push(url);
      if (holdProbes) {
        return new Promise<boolean>((resolve) => pending.push(resolve));
      }
      return Promise.resolve(loadable);
    };

    beforeEach(() => {
      probed = [];
      pending = [];
      holdProbes = false;
      loadable = true;

      // A clean document: whatever a previous spec file left behind is not this one's
      // starting state, and the applier reads the element once, at construction.
      for (const stale of Array.from(document.querySelectorAll('link[rel="icon"]'))) {
        stale.remove();
      }
      link = document.createElement('link');
      link.setAttribute('rel', 'icon');
      link.setAttribute('href', BUNDLED_HREF);
      link.setAttribute('type', BUNDLED_TYPE);
      document.head.appendChild(link);

      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: YOB_API_CONFIG, useValue: CONFIG },
          { provide: FAVICON_PROBE, useValue: probe },
        ],
      });
      http = TestBed.inject(HttpTestingController);
      session = TestBed.inject(SessionStore);
    });

    afterEach(() => {
      // `verify()` first, so an unexpected request fails the test it belongs to. The
      // document is cleaned either way - `beforeEach` also clears stale links, so a
      // failing test cannot leak its icon into the next one.
      try {
        http.verify();
      } finally {
        for (const stale of Array.from(document.querySelectorAll('link[rel="icon"]'))) {
          stale.remove();
        }
        link = null;
      }
    });

    /** Construct the applier. Separate from setup, so a test may alter the document first. */
    function mount(): void {
      TestBed.inject(StoreFavicon);
    }

    /** The live icon link, read from the document rather than from a captured reference. */
    function icon(): HTMLLinkElement | null {
      return document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    }

    /**
     * Let the config resource and the probe catch up.
     *
     * The resource settles its value through a promise, so a `tick()` alone leaves it
     * loading; the probe then resolves on another microtask turn. Both need flushing, and
     * the effect that reads the settled value needs a second tick after them.
     */
    async function settle(): Promise<void> {
      for (let i = 0; i < 8; i++) {
        await Promise.resolve();
      }
      TestBed.tick();
      for (let i = 0; i < 8; i++) {
        await Promise.resolve();
      }
      TestBed.tick();
      for (let i = 0; i < 8; i++) {
        await Promise.resolve();
      }
    }

    async function signIn(): Promise<void> {
      session.restore().subscribe();
      http
        .expectOne((request) => request.url.includes('get_session_context'))
        .flush({ message: { data: AUTHENTICATED } });
      await settle();
    }

    async function stayGuest(): Promise<void> {
      session.restore().subscribe();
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
      session.signOut().subscribe();
      http.expectOne((request) => request.url.includes('logout')).flush({ message: { data: {} } });
      await settle();
    }

    async function answerConfig(config: StoreConfigDto = CONFIGURED): Promise<void> {
      http
        .expectOne((request) => request.url.includes('cms.get_config'))
        .flush({ message: { data: config, notice: 'Store config loaded' } });
      await settle();
    }

    async function answerPublicConfig(
      config: PublicStoreConfigDto = PUBLIC_CONFIGURED,
    ): Promise<void> {
      http
        .expectOne((request) => request.url.includes('cms.get_public_config'))
        .flush({ message: { data: config, notice: 'Public store config loaded' } });
      await settle();
    }

    /* ----------------------------------------------------- the configured favicon */

    describe('when the merchant configured one', () => {
      it('points the tab at it, unprefixed', async () => {
        mount();
        await stayGuest();
        await answerPublicConfig();

        // Site-relative exactly as the backend published it. An origin here would break
        // the first time the deployment moved host.
        expect(icon()?.getAttribute('href')).toBe('/files/public-favicon.png');
        expect(icon()?.getAttribute('href')).not.toContain('http');
      });

      it('derives the type from the format rather than keeping the bundled hint', async () => {
        mount();
        await signIn();
        await answerConfig();

        // `index.html` ships `image/x-icon`. Leaving that on an SVG would tell the browser
        // something untrue about the bytes behind the href.
        expect(icon()?.getAttribute('href')).toBe('/files/favicon.svg');
        expect(icon()?.getAttribute('type')).toBe('image/svg+xml');
      });

      it('accepts an ICO as readily as the other two formats', async () => {
        mount();
        await stayGuest();
        await answerPublicConfig({ ...PUBLIC_CONFIGURED, store_favicon: '/files/brand.ico' });

        // The three documented formats, one per assertion across this suite: SVG from the
        // authenticated endpoint above, PNG from the public one, and ICO here. The
        // extension-to-type mapping itself is covered against `faviconType` directly.
        expect(icon()?.getAttribute('href')).toBe('/files/brand.ico');
        expect(icon()?.getAttribute('type')).toBe('image/x-icon');
      });

      it('asks the browser before writing anything', async () => {
        holdProbes = true;
        mount();
        await stayGuest();
        await answerPublicConfig();

        // The probe is outstanding, so the tab is still on the bundled icon. This is why
        // the icon never flickers to a 404 and back.
        expect(probed).toEqual(['/files/public-favicon.png']);
        expect(icon()?.getAttribute('href')).toBe(BUNDLED_HREF);

        pending[0]?.(true);
        await settle();

        expect(icon()?.getAttribute('href')).toBe('/files/public-favicon.png');
      });

      it('writes once for one configured value', async () => {
        mount();
        await stayGuest();
        await answerPublicConfig();
        await settle();

        // Navigation does not change the config, and rewriting an unchanged href would
        // ask the browser to re-fetch the icon on every tick.
        expect(probed).toEqual(['/files/public-favicon.png']);
      });
    });

    /* ----------------------------------------------------------- the bundled icon */

    describe('when there is nothing to apply', () => {
      it('keeps the bundled icon for an unconfigured store', async () => {
        mount();
        await stayGuest();
        await answerPublicConfig({ ...PUBLIC_CONFIGURED, store_favicon: null });

        expect(icon()?.getAttribute('href')).toBe(BUNDLED_HREF);
        expect(icon()?.getAttribute('type')).toBe(BUNDLED_TYPE);
        // Nothing was even asked about: `null` is a decided answer, not a path to check.
        expect(probed).toEqual([]);
      });

      it('keeps the bundled icon when the configured one will not load', async () => {
        loadable = false;
        mount();
        await stayGuest();
        await answerPublicConfig({ ...PUBLIC_CONFIGURED, store_favicon: '/files/gone.png' });

        // The merchant deleted the attachment and left the setting pointing at it. A
        // `<link>` cannot report that, which is the whole reason for the probe.
        expect(probed).toEqual(['/files/gone.png']);
        expect(icon()?.getAttribute('href')).toBe(BUNDLED_HREF);
        expect(icon()?.getAttribute('type')).toBe(BUNDLED_TYPE);
      });

      it('keeps the bundled icon while the session is still unresolved', async () => {
        mount();
        await settle();

        // Nothing is requested before the session resolves, so there is nothing to apply
        // and the tab must not be touched speculatively.
        expect(probed).toEqual([]);
        expect(icon()?.getAttribute('href')).toBe(BUNDLED_HREF);
        http.expectNone((request) => request.url.includes('cms.get'));
      });

      it('keeps the bundled icon when the config cannot be loaded at all', async () => {
        mount();
        await stayGuest();
        http
          .expectOne((request) => request.url.includes('cms.get_public_config'))
          .flush({}, { status: 500, statusText: 'Internal Server Error' });
        await settle();

        expect(icon()?.getAttribute('href')).toBe(BUNDLED_HREF);
      });
    });

    /* -------------------------------------------------------------- transitions */

    describe('across a sign-in and a sign-out', () => {
      it('keeps the merchant icon through a sign-in, from the authenticated endpoint', async () => {
        mount();
        await stayGuest();
        await answerPublicConfig();
        expect(icon()?.getAttribute('href')).toBe('/files/public-favicon.png');

        await signIn();
        await answerConfig();

        // The same field on the other endpoint. The applier needed no wiring for this -
        // the store's audience changed and the effect re-ran.
        expect(icon()?.getAttribute('href')).toBe('/files/favicon.svg');
        expect(icon()?.getAttribute('type')).toBe('image/svg+xml');
      });

      it('falls back to the bundled icon when the next audience has none', async () => {
        mount();
        await signIn();
        await answerConfig();
        expect(icon()?.getAttribute('href')).toBe('/files/favicon.svg');

        await signOut();
        await answerPublicConfig({ ...PUBLIC_CONFIGURED, store_favicon: null });

        // Both attributes restored, not just the href: an SVG type left behind on
        // `favicon.ico` would be exactly the lie the apply step avoids.
        expect(icon()?.getAttribute('href')).toBe(BUNDLED_HREF);
        expect(icon()?.getAttribute('type')).toBe(BUNDLED_TYPE);
      });

      it('discards a probe that resolves after a newer configuration', async () => {
        holdProbes = true;
        mount();
        await signIn();
        await answerConfig();
        expect(probed).toEqual(['/files/favicon.svg']);

        await signOut();
        await answerPublicConfig();
        expect(probed).toEqual(['/files/favicon.svg', '/files/public-favicon.png']);

        // The authenticated probe comes back last and says yes. It must lose: that icon
        // belongs to a session that no longer exists.
        pending[1]?.(true);
        await settle();
        pending[0]?.(true);
        await settle();

        expect(icon()?.getAttribute('href')).toBe('/files/public-favicon.png');
      });
    });

    /* ------------------------------------------------- a document without the link */

    describe('when index.html carries no icon link', () => {
      it('adds one for a configured favicon', async () => {
        icon()?.remove();
        mount();
        await stayGuest();
        await answerPublicConfig();

        expect(icon()?.getAttribute('href')).toBe('/files/public-favicon.png');
        expect(icon()?.getAttribute('type')).toBe('image/png');
      });

      it('leaves the document as it found it when there is nothing to apply', async () => {
        loadable = false;
        icon()?.remove();
        mount();
        await stayGuest();
        await answerPublicConfig();

        // Nothing to restore to, so the element we added carries no href and the browser
        // is back on its own `/favicon.ico` convention.
        expect(icon()?.getAttribute('href')).toBeNull();
      });
    });
  });
});
