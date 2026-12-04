import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { YOB_API_CONFIG, type YobApiConfig } from '../../foundation/network/yob-api.config';
import { SessionStore } from '../../foundation/session/session.store';
import {
  resolveCopyright,
  type PublicStoreConfigDto,
  type StoreConfigDto,
} from './contracts/store-config.types';
import { StoreConfigStore } from './state/store-config.store';

const CONFIG: YobApiConfig = { methodBasePath: '/api/method/', application: 'TEST_APP' };

const AUTHENTICATED = {
  authenticated: true,
  authentication_method: 'password',
  user: { name: 'buyer@example.invalid', full_name: 'Test Buyer' },
  csrf_token: 'test-csrf',
  context: { profile_name: 'Test Co' },
};

/** The authenticated payload, fully populated. Every field that endpoint publishes. */
const CONFIGURED: StoreConfigDto = {
  company: 'Example Trading Co',
  store_name: 'Example Store',
  store_domain: 'storefront.example',
  store_logo: '/files/logo.png',
  store_favicon: '/files/favicon.ico',
  default_warehouse: null,
  default_currency: 'INR',
  default_price_list: 'Standard Selling',
  footer_copyright: '© {year} Example Trading Co. All rights reserved.',
  footer_menu: 'footer',
  allow_guest_purchase: 0,
  allowed_payment_modes: [],
};

/**
 * The public payload: **exactly** the five branding keys, and deliberately different
 * values from the authenticated one so a test cannot pass by reading the wrong endpoint.
 */
const PUBLIC_CONFIGURED: PublicStoreConfigDto = {
  store_name: 'Example Store (public)',
  store_logo: '/files/public-logo.png',
  store_favicon: '/files/public-favicon.png',
  footer_copyright: '\u00a9 {year} Example Trading Co.',
  footer_menu: 'footer',
};

/**
 * The store configuration contract and its store (API 3.19.0, Phase 37B).
 *
 * Driven through the real `YobApiClient` against `HttpTestingController`, so what is
 * asserted is the request the browser would send and the response shape the backend
 * documents - not a hand-unwrapped payload.
 */
describe('store configuration', () => {
  describe('the {year} token', () => {
    it('resolves every occurrence to the given year', () => {
      // The backend returns the string exactly as the merchant typed it and never
      // formats a date into it, so this is the only place the year enters that line.
      expect(resolveCopyright('© {year} Shayona Technology. All rights reserved.', 2026)).toBe(
        '© 2026 Shayona Technology. All rights reserved.',
      );
      expect(resolveCopyright('{year} Acme · est. {year}', 2026)).toBe('2026 Acme · est. 2026');
    });

    it('defaults to the current year', () => {
      const year = String(new Date().getFullYear());
      expect(resolveCopyright('© {year}')).toBe(`© ${year}`);
    });

    it('leaves a line with no token alone', () => {
      expect(resolveCopyright('© Acme 1998')).toBe('© Acme 1998');
    });

    it('treats blank, whitespace and null as nothing configured', () => {
      // One answer for all three, so no consumer has to decide which kind of empty it is.
      expect(resolveCopyright(null)).toBeNull();
      expect(resolveCopyright(undefined)).toBeNull();
      expect(resolveCopyright('')).toBeNull();
      expect(resolveCopyright('   ')).toBeNull();
    });

    it('is not destructive', () => {
      const original = '© {year} Acme';
      resolveCopyright(original, 2026);

      // Returns a new string and writes nothing back - including nothing to the server.
      expect(original).toBe('© {year} Acme');
    });
  });

  describe('the store', () => {
    let http: HttpTestingController;
    let session: SessionStore;
    let store: StoreConfigStore;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: YOB_API_CONFIG, useValue: CONFIG },
        ],
      });
      http = TestBed.inject(HttpTestingController);
      session = TestBed.inject(SessionStore);
      store = TestBed.inject(StoreConfigStore);
    });

    /**
     * Let the resource catch up.
     *
     * Two things, in this order and both needed. `TestBed.tick()` runs the effect that
     * subscribes the resource to its loader; microtasks then deliver the response, because
     * a resource settles its value through a promise rather than synchronously on the
     * emission. A tick alone leaves it `loading` for ever.
     *
     * There is no `load()` to call any more - the session drives it, which is the point of
     * the design.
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
      session.restore().subscribe();
      http
        .expectOne((request) => request.url.includes('get_session_context'))
        .flush({ message: { data: AUTHENTICATED } });
      await settle();
    }

    /**
     * Confirmed guest: the raw Frappe 403 the real endpoint answers.
     *
     * The exact body matters - the transport layer reads `status` + `exc_type` to tell a
     * missing session from a business refusal, and the session store only becomes `guest`
     * for the former. A hand-waved 403 lands as an unreadable response instead.
     */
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

    /** A restore that could not reach the backend at all: status stays unresolved. */
    async function restoreFails(): Promise<void> {
      session.restore().subscribe();
      http
        .expectOne((request) => request.url.includes('get_session_context'))
        .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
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

    /* ------------------------------------------------- which endpoint, for whom */

    describe('choosing an endpoint', () => {
      it('reads cms.get_config for a signed-in buyer, with GET and no parameters', async () => {
        await signIn();

        const request = http.expectOne((r) => r.url.includes('cms.get_config'));
        expect(request.request.method).toBe('GET');
        // The customer comes from the session; there is nothing to pass and nothing a URL
        // could widen.
        expect(request.request.params.keys()).toHaveLength(0);
        request.flush({ message: { data: CONFIGURED, notice: 'Store config loaded' } });
        await settle();

        expect(store.audience()).toBe('customer');
        expect(store.storeName()).toBe('Example Store');
      });

      it('reads cms.get_public_config for a visitor, with GET and no parameters', async () => {
        await stayGuest();

        const request = http.expectOne((r) => r.url.includes('cms.get_public_config'));
        expect(request.request.method).toBe('GET');
        expect(request.request.params.keys()).toHaveLength(0);
        request.flush({
          message: { data: PUBLIC_CONFIGURED, notice: 'Public store config loaded' },
        });
        await settle();

        expect(store.audience()).toBe('public');
        expect(store.storeName()).toBe('Example Store (public)');
      });

      it('never asks for the authenticated config without a session', async () => {
        await stayGuest();
        await answerPublicConfig();

        // The gate is the backend's, and a request certain to be refused is one the
        // storefront should not be making on every public page.
        http.expectNone((request) => request.url.includes('cms.get_config'));
      });

      it('asks for nothing at all while the session is still resolving', async () => {
        // `restore()` has not been called, so the status is unresolved rather than
        // decided. Fetching the public config here and the authenticated one a moment
        // later would be two requests on every cold load for a signed-in buyer.
        await settle();

        expect(store.audience()).toBeNull();
        expect(store.branding()).toBeNull();
        http.expectNone((request) => request.url.includes('cms.get_config'));
        http.expectNone((request) => request.url.includes('cms.get_public_config'));
      });

      it('falls through to the public config when the session cannot be resolved', async () => {
        await restoreFails();

        // A backend outage is no reason for the shell to lose its brand, and the public
        // endpoint needs no session.
        expect(store.audience()).toBe('public');
        await answerPublicConfig();
        expect(store.storeLogo()).toBe('/files/public-logo.png');
      });
    });

    /* ------------------------------------------------------- session transitions */

    describe('session transitions', () => {
      it('switches to the authenticated config on sign-in', async () => {
        await stayGuest();
        await answerPublicConfig();
        expect(store.storeName()).toBe('Example Store (public)');

        // Signing in is the only trigger: nothing calls a reload.
        session.signInWithPassword({ username: 'buyer', password: 'secret' }).subscribe();
        http
          .expectOne((request) => request.url.includes('login_with_password'))
          .flush({ message: { data: AUTHENTICATED } });
        await settle();

        expect(store.audience()).toBe('customer');
        await answerConfig();
        expect(store.storeName()).toBe('Example Store');
      });

      it('switches back to the public config on sign-out', async () => {
        await signIn();
        await answerConfig();
        expect(store.storeName()).toBe('Example Store');

        await signOut();

        expect(store.audience()).toBe('public');
        await answerPublicConfig();
        expect(store.storeName()).toBe('Example Store (public)');
      });

      it('retains no authenticated-only configuration after sign-out', async () => {
        await signIn();
        await answerConfig();
        expect(store.branding()?.store_logo).toBe('/files/logo.png');

        await signOut();

        // Before the public response has even arrived, the previous payload is gone -
        // a resource resets its value when its params change. Nothing authenticated is
        // left in a signal for the next visitor to read.
        expect(store.branding()).toBeNull();
        expect(store.storeLogo()).toBeNull();
        expect(store.footerCopyright()).toBeNull();
        expect(store.footerMenuKey()).toBeNull();

        await answerPublicConfig();
        // And what replaces it is the public projection, not the remembered one.
        expect(store.branding()?.store_logo).toBe('/files/public-logo.png');
      });

      it('does not let a slow authenticated response land after sign-out', async () => {
        await signIn();
        const inFlight = http.expectOne((r) => r.url.includes('cms.get_config'));

        await signOut();

        // The resource unsubscribes when its key changes, which aborts the request. This
        // matters more than a stale value would: the two responses have different
        // shapes, so an authenticated payload arriving on the guest shell would publish
        // fields the public contract does not carry.
        // Cancelled means the response can never be delivered: Angular's testing backend
        // refuses to flush one, which is the strongest form of this guarantee.
        expect(inFlight.cancelled).toBe(true);
        expect(() => inFlight.flush({ message: { data: CONFIGURED } })).toThrow(/cancelled/i);
        await settle();

        expect(store.audience()).toBe('public');
        expect(store.storeName()).not.toBe('Example Store');

        await answerPublicConfig();
        expect(store.storeName()).toBe('Example Store (public)');
      });

      it('does not let a slow public response land after sign-in', async () => {
        await stayGuest();
        const inFlight = http.expectOne((r) => r.url.includes('cms.get_public_config'));

        session.signInWithPassword({ username: 'buyer', password: 'secret' }).subscribe();
        http
          .expectOne((request) => request.url.includes('login_with_password'))
          .flush({ message: { data: AUTHENTICATED } });
        await settle();

        expect(inFlight.cancelled).toBe(true);
        expect(() => inFlight.flush({ message: { data: PUBLIC_CONFIGURED } })).toThrow(
          /cancelled/i,
        );
        await settle();

        expect(store.audience()).toBe('customer');
        expect(store.storeName()).not.toBe('Example Store (public)');
      });

      it('asks once per audience, however often anything reads it', async () => {
        await signIn();
        await answerConfig();

        // Three consumers read this payload - the brand, the copyright and the footer
        // menu key - on every page. Navigation changes no key, so it costs nothing.
        store.storeLogo();
        store.footerCopyright();
        store.footerMenuKey();
        await settle();
        await settle();

        http.expectNone((request) => request.url.includes('cms.get_config'));
        http.expectNone((request) => request.url.includes('cms.get_public_config'));
      });
    });

    /* ------------------------------------------------------------ what it exposes */

    describe('what it exposes', () => {
      it('publishes the five branding fields from either endpoint', async () => {
        await signIn();
        await answerConfig();

        expect(store.storeLogo()).toBe('/files/logo.png');
        expect(store.storeFavicon()).toBe('/files/favicon.ico');
        expect(store.footerMenuKey()).toBe('footer');
        expect(store.footerCopyright()).toContain('Example Trading Co');
        expect(store.storeName()).toBe('Example Store');
      });

      it('publishes the same five from the public endpoint', async () => {
        await stayGuest();
        await answerPublicConfig();

        expect(store.storeLogo()).toBe('/files/public-logo.png');
        expect(store.storeFavicon()).toBe('/files/public-favicon.png');
        expect(store.footerMenuKey()).toBe('footer');
        expect(store.footerCopyright()).toContain('Example Trading Co');
        expect(store.storeName()).toBe('Example Store (public)');
      });

      it('never prefixes the favicon path with an origin either', async () => {
        await stayGuest();
        await answerPublicConfig();

        // The same rule the logo is held to, asserted separately because they are
        // separate fields: one build has to serve any deployment.
        expect(store.storeFavicon()).toBe('/files/public-favicon.png');
        expect(store.storeFavicon()).not.toContain('http');
      });

      it('reads the favicon independently of the logo', async () => {
        await stayGuest();
        await answerPublicConfig({
          ...PUBLIC_CONFIGURED,
          store_logo: null,
        });

        // A merchant may configure either attachment without the other, and the backend
        // applies its publication rule to each field on its own. A favicon that vanished
        // because the logo was refused would be a client-side invention.
        expect(store.storeLogo()).toBeNull();
        expect(store.storeFavicon()).toBe('/files/public-favicon.png');
      });

      it('never prefixes the logo path with an origin', async () => {
        await stayGuest();
        await answerPublicConfig();

        // Site-relative and same-origin by design: that is what lets one build serve any
        // deployment. A rewritten path would break the first time the backend changed host.
        expect(store.storeLogo()).toBe('/files/public-logo.png');
        expect(store.storeLogo()).not.toContain('http');
      });

      it('treats a cleared logo attachment as no logo', async () => {
        await stayGuest();
        // A cleared Frappe `Attach Image` can arrive as an empty string rather than null,
        // and `src=""` re-requests the current page before failing as an image.
        await answerPublicConfig({ ...PUBLIC_CONFIGURED, store_logo: '   ' });

        expect(store.storeLogo()).toBeNull();
      });

      it('treats a logo the backend refused to publish as no logo, for a visitor', async () => {
        await stayGuest();
        // `public_logo_url()` answers `null` for an attachment it cannot positively
        // establish as a public file of the site. Angular adds no check of its own -
        // absence is the whole handling.
        await answerPublicConfig({ ...PUBLIC_CONFIGURED, store_logo: null });

        expect(store.storeLogo()).toBeNull();
        expect(store.hasFailed()).toBe(false);
      });

      it('treats it as no logo for a signed-in buyer too', async () => {
        await signIn();
        // Since API 3.17.0 `cms.get_config` applies the SAME publication helper, so an
        // unsafe logo is withheld from the authenticated shell as well. Signing in cannot
        // reveal a picture a visitor was refused.
        await answerConfig({ ...CONFIGURED, store_logo: null });

        expect(store.audience()).toBe('customer');
        expect(store.storeLogo()).toBeNull();
        expect(store.hasFailed()).toBe(false);
      });

      it('keeps the refusal across a sign-in and a sign-out', async () => {
        await stayGuest();
        await answerPublicConfig({ ...PUBLIC_CONFIGURED, store_logo: null });
        expect(store.storeLogo()).toBeNull();

        session.signInWithPassword({ username: 'buyer', password: 'secret' }).subscribe();
        http
          .expectOne((request) => request.url.includes('login_with_password'))
          .flush({ message: { data: AUTHENTICATED } });
        await settle();
        await answerConfig({ ...CONFIGURED, store_logo: null });
        expect(store.storeLogo()).toBeNull();

        await signOut();
        await answerPublicConfig({ ...PUBLIC_CONFIGURED, store_logo: null });

        // A transition is not a way around publication safety: the refusal is a property
        // of the stored value, and both endpoints apply the same rule to it.
        expect(store.storeLogo()).toBeNull();
      });

      it('publishes a valid logo to both audiences', async () => {
        await signIn();
        await answerConfig(CONFIGURED);
        expect(store.storeLogo()).toBe('/files/logo.png');

        await signOut();
        await answerPublicConfig(PUBLIC_CONFIGURED);

        // The other half of the same rule: a logo the backend WILL publish is published
        // to both, so the refusal above is about the value and not about the audience.
        expect(store.storeLogo()).toBe('/files/public-logo.png');
      });

      it('reports an unconfigured store as five absences', async () => {
        await stayGuest();
        await answerPublicConfig({
          store_name: null,
          store_logo: null,
          store_favicon: null,
          footer_copyright: null,
          footer_menu: null,
        });

        expect(store.storeLogo()).toBeNull();
        expect(store.storeFavicon()).toBeNull();
        expect(store.footerCopyright()).toBeNull();
        expect(store.footerMenuKey()).toBeNull();
        expect(store.storeName()).toBeNull();
        expect(store.hasFailed()).toBe(false);
      });
    });

    /* ----------------------------------------------------------------- failure */

    describe('when it cannot be loaded', () => {
      it('fails quietly, leaving every consumer on its default', async () => {
        await stayGuest();
        http
          .expectOne((request) => request.url.includes('cms.get_public_config'))
          .flush(
            { message: { errors: [{ code: 'internal_server_error', detail: 'boom' }] } },
            { status: 500, statusText: 'Server Error' },
          );
        await settle();

        // Branding is decoration on a storefront that has to work without it. An error
        // banner on every page, for something the buyer never asked to see, would be worse
        // than the absence.
        expect(store.hasFailed()).toBe(true);
        expect(store.isLoading()).toBe(false);
        expect(store.branding()).toBeNull();
        expect(store.storeLogo()).toBeNull();
        expect(store.footerCopyright()).toBeNull();
        expect(store.footerMenuKey()).toBeNull();
      });

      it('does not retry after a failure', async () => {
        await signIn();
        http
          .expectOne((request) => request.url.includes('cms.get_config'))
          .flush(
            { message: { errors: [{ code: 'internal_server_error' }] } },
            { status: 500, statusText: 'Server Error' },
          );
        await settle();
        await settle();

        http.expectNone((request) => request.url.includes('cms.get_config'));
      });

      it('still switches audience after a failure', async () => {
        await signIn();
        http
          .expectOne((request) => request.url.includes('cms.get_config'))
          .flush(
            { message: { errors: [{ code: 'internal_server_error' }] } },
            { status: 500, statusText: 'Server Error' },
          );
        await settle();
        expect(store.hasFailed()).toBe(true);

        await signOut();

        // A failed authenticated load must not strand the store: the next shell gets its
        // own attempt.
        await answerPublicConfig();
        expect(store.hasFailed()).toBe(false);
        expect(store.storeName()).toBe('Example Store (public)');
      });
    });
  });
});
