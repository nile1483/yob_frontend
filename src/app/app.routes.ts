import type { Routes } from '@angular/router';

import { environment } from '../environments/environment';
import { DEFAULT_AUTHENTICATED_PATH } from './foundation/session/return-url';
import { guestRouteMatch, secureRouteGuard } from './foundation/session/session.guard';
import { PublicShell } from './shells/public/public-shell';
import { SecureShell } from './shells/secure/secure-shell';

/**
 * Two route branches, each with its own shell.
 *
 * ```text
 * /                        -> redirects to /catalog
 *
 * PUBLIC   (PublicShell, no guard)
 *   /login                 access domain
 *   /payment/:token        payment domain - token-based, guest-accessible
 *   /pages/:slug           content domain - ONLY while signed out (canMatch)
 *   /terms                 content domain
 *   /session-unavailable   content domain
 *
 * SECURE   (SecureShell, secureRouteGuard)
 *   /home                  home domain - the authenticated landing page
 *   /catalog               catalog domain
 *   /orders                orders domain
 *   /account               account domain
 *
 * anything else            not-found, inside PublicShell
 * ```
 *
 * Both branches sit at `path: ''`, which is what lets each have its own shell without
 * prefixing URLs. The router tries them in order and backtracks when no child matches,
 * so ordering carries meaning:
 *
 * 1. the root redirect is `pathMatch: 'full'`, so it claims only the empty URL
 * 2. public comes before secure, so `/login` can never be swallowed by the guard
 * 3. not-found is last, because a `**` child inside an earlier shell would match every
 *    URL and the secure branch would never be reached
 *
 * ## One URL, two branches: `/pages/:slug`
 *
 * `pages` is the one path registered in **both** branches, and ordering plus `canMatch`
 * is what makes that work rather than a conflict. The public entry comes first and claims
 * the URL only while nobody is signed in; `canMatch` returning false makes the router
 * *skip* it and keep looking, so a signed-in buyer falls through to the secure entry and
 * gets the shell, the guard and the customer-priced page that existed before Phase 35B.
 *
 * It is deliberately **not** a root `/:slug`. A catch-all at the root would compete with
 * every current and future storefront path - products, categories, account, orders,
 * payment - and force a reserved-word list that the explicit `/pages/` namespace makes
 * unnecessary.
 *
 * Domain areas are lazy-loaded and own their own routes file. Adding a business area
 * means adding one entry here; removing one in a copied client means deleting it.
 * Access control belongs to the branch, never to individual pages.
 */
export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    // Shared with the return-URL fallback so the two cannot drift apart.
    redirectTo: DEFAULT_AUTHENTICATED_PATH,
  },

  // ---------------------------------------------------------------- public
  {
    path: '',
    component: PublicShell,
    children: [
      {
        path: 'login',
        loadChildren: () => import('./domains/access/access.routes').then((m) => m.ACCESS_ROUTES),
      },
      {
        // Public on purpose: the checkout token in the URL is the credential, and the
        // buyer may arrive with no session, on another device, from a link.
        path: 'payment',
        loadChildren: () =>
          import('./domains/payment/payment.routes').then((m) => m.PAYMENT_ROUTES),
      },
      {
        // Merchant pages for a signed-out visitor: legal and information pages that must
        // be readable by somebody who has never logged in. `canMatch` keeps this entry to
        // exactly that case - a signed-in buyer skips it and reaches the secure entry
        // below, which is unchanged. See `PUBLIC_PAGE_ROUTES`.
        path: 'pages',
        canMatch: [guestRouteMatch],
        loadChildren: () =>
          import('./domains/content/public-page.routes').then((m) => m.PUBLIC_PAGE_ROUTES),
      },
      {
        path: '',
        loadChildren: () =>
          import('./domains/content/content.routes').then((m) => m.CONTENT_ROUTES),
      },
    ],
  },

  // ---------------------------------------------------------------- secure
  {
    path: '',
    component: SecureShell,
    canActivate: [secureRouteGuard],
    children: [
      {
        // The authenticated landing page: application-owned structure, merchant content.
        // Deliberately not a Storefront Page - see `HomePage`.
        path: 'home',
        loadChildren: () => import('./domains/home/home.routes').then((m) => m.HOME_ROUTES),
      },
      {
        path: 'catalog',
        loadChildren: () =>
          import('./domains/catalog/catalog.routes').then((m) => m.CATALOG_ROUTES),
      },
      {
        // The quick browse. A sibling of `catalog`, not a route inside it and not a
        // redirect through `/category/:slug`: it browses the whole catalogue rather than
        // one category, so there is no slug to redirect to and no synthetic category to
        // invent. `/catalog/:categorySlug` is untouched by it.
        path: 'products',
        loadComponent: () =>
          import('./domains/catalog/pages/products-page').then((m) => m.ProductsPage),
        title: 'All products',
      },
      {
        path: 'cart',
        loadChildren: () => import('./domains/cart/cart.routes').then((m) => m.CART_ROUTES),
      },
      {
        path: 'checkout',
        loadChildren: () =>
          import('./domains/checkout/checkout.routes').then((m) => m.CHECKOUT_ROUTES),
      },
      {
        path: 'orders',
        loadChildren: () => import('./domains/orders/orders.routes').then((m) => m.ORDERS_ROUTES),
      },
      {
        path: 'account',
        loadChildren: () =>
          import('./domains/account/account.routes').then((m) => m.ACCOUNT_ROUTES),
      },
      {
        // Merchant-authored pages. Secure because `cms.get_page` needs the storefront
        // Customer: a page may hold a Product Grid, and a grid is priced for the buyer
        // looking at it. A signed-out visitor never reaches this entry - the public one
        // in the branch above claims the URL first - so this remains the signed-in
        // reading, exactly as before Phase 35B.
        path: 'pages',
        loadChildren: () =>
          import('./domains/content/page.routes').then((m) => m.STOREFRONT_PAGE_ROUTES),
      },
    ],
  },

  // Empty in production. See AppEnvironment.devRoutes.
  ...environment.devRoutes,

  // ------------------------------------------------------------- not found
  {
    path: '',
    component: PublicShell,
    children: [
      {
        path: '**',
        loadComponent: () =>
          import('./domains/content/pages/not-found-page').then((m) => m.NotFoundPage),
        title: 'Page not found',
      },
    ],
  },
];
