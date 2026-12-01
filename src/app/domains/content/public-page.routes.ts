import type { Routes } from '@angular/router';

/**
 * The same merchant page route, for a visitor with no session (Phase 35B).
 *
 * `/pages/:slug` - the identical namespace `STOREFRONT_PAGE_ROUTES` serves to a signed-in
 * buyer. Which of the two a URL reaches is decided by `guestRouteMatch` in
 * `app.routes.ts`, so the slug a merchant stores, the link a menu builds and the URL a
 * visitor can bookmark are one thing whether or not anybody is signed in.
 *
 * `data.access` is what makes it the public one: `StorefrontPage` binds it as an input
 * and calls `cms.get_public_page` instead of `cms.get_page`. It lives in route data
 * rather than in a query parameter on purpose - a URL must not be able to choose which
 * authorization a page is read under - and the component defaults to `customer`, so the
 * public reading is only ever the one that says so.
 *
 * Its own file rather than a flag on the existing one: these are two routes, in two
 * branches, under two shells, and the pre-existing authenticated route is left exactly as
 * it was.
 */
export const PUBLIC_PAGE_ROUTES: Routes = [
  {
    path: ':slug',
    data: { access: 'public' },
    loadComponent: () => import('./pages/storefront-page').then((m) => m.StorefrontPage),
  },
];
