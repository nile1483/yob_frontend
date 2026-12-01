import { Service, inject } from '@angular/core';
import { map, type Observable } from 'rxjs';

import { YobApiClient } from '../../../foundation/network/yob-api-client';
import type { MenuDto } from '../contracts/cms.types';
import type { StorefrontPageDto } from '../contracts/page.types';
import type { ContentRouteKey, RouteContentDto } from '../contracts/route-content.types';
import type { PublicStoreConfigDto, StoreConfigDto } from '../contracts/store-config.types';

const GET_CONFIG = 'yob_storefront.api.cms.get_config';
const GET_PUBLIC_CONFIG = 'yob_storefront.api.cms.get_public_config';
const GET_MENU = 'yob_storefront.api.cms.get_menu';
const GET_PUBLIC_MENU = 'yob_storefront.api.cms.get_public_menu';
const GET_PAGE = 'yob_storefront.api.cms.get_page';
const GET_PUBLIC_PAGE = 'yob_storefront.api.cms.get_public_page';
const GET_ROUTE_CONTENT = 'yob_storefront.api.cms.get_route_content';

/**
 * The CMS endpoints the storefront reads.
 *
 * Store configuration, menus and merchant pages, each in an authenticated and a public
 * flavour since Phase 35B, plus system route content (Phase 25H).
 *
 * ## Three pairs, and the pairing is the contract
 *
 * ```text
 *                 authenticated shell        anonymous shell
 * branding        getConfig()                getPublicConfig()
 * menus           getMenu()                  getPublicMenu()
 * page content    getPage()                  getPublicPage()
 * ```
 *
 * Each public method is a **separate, strictly smaller** endpoint rather than the same
 * one with its gate removed: the authenticated three are untouched by Phase 35B and keep
 * carrying what only a signed-in buyer may see. Callers choose a column by whether a
 * storefront session exists, never by which route is being rendered.
 */
@Service()
export class CmsApi {
  private readonly api = inject(YobApiClient);

  /**
   * The store's own settings: branding, defaults and footer configuration.
   *
   * **Authenticated, and still so after Phase 35B.** Gated by `require_application` on
   * the backend, and deliberately not weakened: it carries the company, warehouse,
   * currency, price list and payment configuration that only a signed-in buyer may see.
   * A visitor reads {@link getPublicConfig} instead - see {@link StoreConfigStore},
   * which never calls this one without a session.
   *
   * Customer-independent, which is why the backend caches it and why one load per
   * session is enough here.
   */
  getConfig(): Observable<StoreConfigDto> {
    return this.api.get<StoreConfigDto>(GET_CONFIG).pipe(map((response) => response.data));
  }

  /**
   * The merchant's branding, for a visitor who is **not signed in** (API 3.17.0).
   *
   * **Public.** Guest-accessible by design: it is the frame around an anonymous
   * `/pages/:slug` and the sign-in screen, both of which must render the merchant's own
   * shell.
   *
   * ## Why a second method rather than dropping the gate on the first
   *
   * `getConfig` carries the company, warehouse, currency, price list and payment
   * configuration, none of which belongs to an anonymous visitor. So this is a separate
   * projection of **exactly four** branding keys, built field by field on the backend -
   * which is also why its DTO is a closed alias rather than a wider shape.
   *
   * `store_logo` is re-validated at publication here and answers `null` for anything the
   * backend cannot positively establish as a public attachment, so an unsafe logo arrives
   * as an ordinary absence. Nothing in Angular re-checks it.
   */
  getPublicConfig(): Observable<PublicStoreConfigDto> {
    return this.api
      .get<PublicStoreConfigDto>(GET_PUBLIC_CONFIG)
      .pipe(map((response) => response.data));
  }

  /**
   * One published menu tree, by its merchant-facing key.
   *
   * Customer-independent, per the contract - the same tree for every signed-in buyer,
   * which is what makes it safe for a single shared store to hold one copy.
   *
   * Wire-documented failure: `menu_not_found` (404) for an unknown **or disabled** menu.
   * The two are deliberately indistinguishable, so nothing here tries to tell them
   * apart or to report which it was.
   */
  getMenu(menuKey: string): Observable<MenuDto> {
    return this.api
      .get<MenuDto>(GET_MENU, { menu_key: menuKey })
      .pipe(map((response) => response.data));
  }

  /**
   * The same menu tree, for a visitor who is **not signed in** (API 3.17.0).
   *
   * **Public, and deliberately narrower than a public `getMenu`.** It answers only for a
   * menu the merchant has designated public - today the one selected as the footer menu
   * and named by {@link getPublicConfig} - so the client proposes a key and the server
   * authorises it. Opening `getMenu` instead would have published the merchant's whole
   * category navigation to anyone who guessed a key.
   *
   * **Do not ask it for the header menu.** `main` is not a public key and will be
   * refused; the header's navigation stays behind the application gate.
   *
   * The response is the identical `MenuDto` the authenticated endpoint returns, which is
   * what lets one renderer serve both shells.
   *
   * Wire-documented failure: `menu_not_found` (404) for a key that is **not public**, a
   * disabled menu **or** an unknown one. All three are one answer on purpose - a client
   * must not be able to tell them apart, or it could enumerate a merchant's menus - so
   * nothing here branches on the difference.
   */
  getPublicMenu(menuKey: string): Observable<MenuDto> {
    return this.api
      .get<MenuDto>(GET_PUBLIC_MENU, { menu_key: menuKey })
      .pipe(map((response) => response.data));
  }

  /**
   * One published page, with its ordered blocks.
   *
   * **This is the whole page.** A Product Grid's rows arrive already selected and priced
   * by the catalogue service under the buyer's own pricing context, so nothing that
   * renders a page needs a second request to interpret a block.
   *
   * Customer-priced, therefore never cacheable across buyers - which is also why it needs
   * a session, unlike a menu.
   *
   * Wire-documented failure: `page_not_found` (404) for an unknown **or unpublished**
   * page, deliberately indistinguishable.
   */
  getPage(slug: string): Observable<StorefrontPageDto> {
    return this.api
      .get<StorefrontPageDto>(GET_PAGE, { slug })
      .pipe(map((response) => response.data));
  }

  /**
   * The same published page, for a visitor who is **not signed in** (API 3.16.0).
   *
   * ## Why a second method rather than a flag on the first
   *
   * These are two different endpoints with two different authorizations, and conflating
   * them would hide the one fact that matters: `get_page` needs the storefront Customer
   * and prices Product Grids for them, and this one needs nothing at all. A privacy
   * policy has to be readable by somebody who has never logged in, and the authenticated
   * contract was deliberately not weakened to allow that.
   *
   * ## It legitimately returns fewer blocks
   *
   * The backend drops `product_grid` and `target_progress` **before** projecting, because
   * each describes one buyer. So the same slug can answer with four blocks here and five
   * through {@link getPage}, and that is correct rather than a partial response. Nothing
   * in Angular re-applies that filter: the security boundary is the endpoint, not the
   * renderer.
   *
   * Wire-documented failure: `page_not_found` (404) for an unknown **or unpublished**
   * page, deliberately indistinguishable so a guest cannot discover which drafts exist.
   */
  getPublicPage(slug: string): Observable<StorefrontPageDto> {
    return this.api
      .get<StorefrontPageDto>(GET_PUBLIC_PAGE, { slug })
      .pipe(map((response) => response.data));
  }

  /**
   * Every content slot of **one application route**, in a single request.
   *
   * One call per route, never per slot: the backend deliberately answers with all of a
   * route's slots - empty ones included - so a cart that asked twice for `above_cart`
   * and `below_cart` would be throwing away half of each response.
   *
   * `slots[].blocks` is the identical `ContentBlock` union `get_page` returns, produced
   * by the same projector, which is what lets one renderer serve both.
   *
   * Customer-specific, for the same reason a page is: a slot may hold a Product Grid,
   * priced through the buyer's own context. Never shared across buyers.
   *
   * Wire-documented failure: `content_route_unknown` (422) for a route that cannot hold
   * content - login, checkout and payment are excluded by decision. Normal Angular code
   * cannot reach it, because {@link ContentRouteKey} makes those keys unspellable.
   */
  getRouteContent(routeKey: ContentRouteKey): Observable<RouteContentDto> {
    return this.api
      .get<RouteContentDto>(GET_ROUTE_CONTENT, { route_key: routeKey })
      .pipe(map((response) => response.data));
  }
}
