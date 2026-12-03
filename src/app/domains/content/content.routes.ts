import type { Routes } from '@angular/router';

/**
 * Public static pages.
 *
 * `not-found` and `session-unavailable` are structural rather than editorial, but they
 * are static public pages with no data layer, so they live here instead of earning a
 * folder of their own.
 *
 * Editorial content is **not** here and must not come back: a merchant's legal and
 * informational pages are `YOB Storefront Page` documents served at `/pages/:slug`. The
 * `terms` placeholder this group used to carry went in Phase 36C for that reason.
 */
export const CONTENT_ROUTES: Routes = [
  {
    path: 'session-unavailable',
    loadComponent: () =>
      import('./pages/session-unavailable-page').then((m) => m.SessionUnavailablePage),
    title: 'Service unavailable',
  },
];
