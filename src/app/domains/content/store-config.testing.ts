import type { HttpTestingController } from '@angular/common/http/testing';

import type { PublicStoreConfigDto, StoreConfigDto } from './contracts/store-config.types';

/**
 * A store where the merchant has configured nothing.
 *
 * The real default, and the one most sites are in: every branding field blank, so the
 * storefront keeps its own wordmark and its bundled favicon and renders no footer menu or
 * copyright. Shaped from the OpenAPI 3.19.0 `get_config` example with its nulls intact.
 */
export const UNCONFIGURED_STORE: StoreConfigDto = {
  company: null,
  store_name: null,
  store_domain: null,
  store_logo: null,
  store_favicon: null,
  default_warehouse: null,
  default_currency: 'INR',
  default_price_list: null,
  footer_copyright: null,
  footer_menu: null,
  allow_guest_purchase: 0,
  allowed_payment_modes: [],
};

/** The five branding keys of an unconfigured store, as `get_public_config` answers. */
export const UNCONFIGURED_PUBLIC_STORE: PublicStoreConfigDto = {
  store_name: null,
  store_logo: null,
  store_favicon: null,
  footer_copyright: null,
  footer_menu: null,
};

/**
 * Answer whichever store-config request the shell made, so `verify()` stays useful.
 *
 * ## Why specs need this at all
 *
 * Since Phase 35B both shells render the brand and the shared footer, and those read a
 * config endpoint once per session. A catalog spec is not about branding, but its shell
 * still issues that request - so `http.verify()` would fail on an open request that is
 * entirely expected.
 *
 * Draining it *and answering it* is deliberate, for the same reason
 * {@link answerRouteContent} does: ignoring the request would make `verify()` blind to it
 * for ever, where answering it keeps every **other** unmatched request a failure.
 *
 * ## It answers both endpoints, each in its own shape
 *
 * Which one a spec provokes depends on whether it signed in, and a spec that is not about
 * branding should not have to know. So this drains the authenticated and the public
 * endpoint - and replies to each with **its own** payload, because the public contract
 * carries exactly five keys and a helper that answered it with the wider shape would let
 * a client start reading a field production never publishes there.
 *
 * The reply is an unconfigured store by default, because that is the state a spec which
 * is not about branding should be running against. A spec that wants a configured one
 * passes its own.
 *
 * Compiled for tests only - `tsconfig.app.json` excludes `*.testing.ts` - so it can never
 * reach a production bundle.
 */
export function answerStoreConfig(
  http: HttpTestingController,
  config: StoreConfigDto = UNCONFIGURED_STORE,
): number {
  // The wire shape, not the unwrapped one: these specs run through the real
  // `YobApiClient`, and a pre-unwrapped body would skip the layer under test.
  const authenticated = http.match((request) => request.url.includes('cms.get_config'));
  for (const request of authenticated) {
    request.flush({ message: { data: config, notice: 'Store config loaded' } });
  }

  const publicOpen = http.match((request) => request.url.includes('cms.get_public_config'));
  for (const request of publicOpen) {
    request.flush({
      message: {
        data: {
          store_name: config.store_name,
          store_logo: config.store_logo,
          store_favicon: config.store_favicon,
          footer_copyright: config.footer_copyright,
          footer_menu: config.footer_menu,
        },
        notice: 'Public store config loaded',
      },
    });
  }

  return authenticated.length + publicOpen.length;
}
