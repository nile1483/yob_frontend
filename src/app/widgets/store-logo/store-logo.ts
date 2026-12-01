import { Component, computed, inject, signal } from '@angular/core';

import { StoreConfigStore } from '../../domains/content/state/store-config.store';

/**
 * The application's own brand, used when the merchant has configured no logo.
 *
 * Source-owned, deliberately: a copied client project changes its brand by editing this
 * line or dropping an asset beside it, and there is no "default logo" setting. The
 * configured logo replaces it; it is not a second logo system.
 */
export const DEFAULT_BRAND_NAME = 'Your Order Book';

/**
 * The storefront's logo mark: the merchant's image, or the application's wordmark.
 *
 * ```html
 * <a routerLink="/home" class="text-lg font-semibold tracking-tight"><yob-store-logo /></a>
 * ```
 *
 * ## The mark only, never the link
 *
 * Each shell owns where its brand goes: `/home` for a signed-in buyer, `/` for a
 * visitor. So this renders the mark and the shell keeps its own anchor - which is also
 * why the wordmark carries no type styling of its own. It inherits from the anchor it
 * sits in, so an unconfigured store renders **exactly** the header it rendered before
 * this component existed.
 *
 * ## It is the same mark in both shells (Phase 35B)
 *
 * Since API 3.17.0 the merchant's logo is readable by a signed-out visitor through
 * `cms.get_public_config`, so this renders the configured logo on the sign-in page and on
 * an anonymous `/pages/:slug` exactly as it does inside the authenticated storefront.
 * Which endpoint supplied it is `StoreConfigStore`'s business; nothing here knows, and
 * signing in or out does not change what this component does.
 *
 * ## Configured, bundled, and broken are three cases, not two
 *
 * `store_logo` is a site-relative public path such as `/files/logo.png`, read through
 * `mediaUrl()` and used **unprefixed** - same origin by design, which is what lets one
 * build serve any deployment. A path that is absent, blank, or that fails to load in the
 * browser all fall back to the wordmark, by the same `(error)` rule `app-media` already
 * uses for product imagery. There is no retry and no second asset: a header that
 * silently shows the store's name is a better answer than a broken-image icon.
 *
 * A logo the backend **refused to publish** - a private attachment, an external URL -
 * arrives as `null` from the public endpoint and is simply the first of those cases.
 * Angular adds no file-security check of its own; that boundary is the server's, and a
 * second one here could only disagree with it.
 *
 * ## Why not `NgOptimizedImage`
 *
 * It requires either an intrinsic `width`/`height` or a sized `fill` container, and a
 * merchant logo has neither - its aspect ratio is whatever they uploaded. Declaring a
 * box would crop or stretch somebody's logo, which is the one thing a brand mark must
 * not do. So the height is capped, the width follows the image, and `object-contain`
 * guarantees the picture is never distorted. The project's `NgOptimizedImage` rule is
 * about catalog and content imagery, where the design owns the box; see `app-media`.
 */
@Component({
  selector: 'yob-store-logo',
  host: { class: 'inline-flex items-center' },
  template: `
    @if (logo(); as src) {
      <!-- Capped in height so the header keeps the one bar height every page shares, and
           in width so a wide logo cannot push the navigation off a phone. -->
      <img
        [src]="src"
        [alt]="logoAlt()"
        class="h-8 w-auto max-w-[9rem] object-contain sm:max-w-[12rem]"
        (error)="onError()"
        data-testid="store-logo-image"
      />
    } @else {
      <!-- Unstyled on purpose: it inherits the anchor's type, so this is the same
           wordmark the shells rendered literally before Phase 35B. -->
      <span data-testid="store-logo-wordmark">{{ brandName }}</span>
    }
  `,
})
export class StoreLogo {
  private readonly store = inject(StoreConfigStore);

  /** A URL that failed to load is treated exactly as no URL at all. */
  private readonly failed = signal(false);

  protected readonly logo = computed(() => (this.failed() ? null : this.store.storeLogo()));

  /**
   * The image's accessible name.
   *
   * The merchant's own store name where the config supplies one, because the image
   * carries the whole accessible name of the brand link around it - an empty `alt` would
   * leave that link announced as its URL.
   */
  protected readonly logoAlt = computed(() => this.store.storeName() ?? DEFAULT_BRAND_NAME);

  /**
   * The wordmark, which is **always this application's own brand**.
   *
   * Deliberately not the configured `store_name`. The fallback for an absent logo is the
   * bundled default, and quietly substituting the store's name would be a second,
   * undeclared branding mechanism - a store that set a name but no logo would get a
   * wordmark nobody asked for. A copied client project changes this by editing
   * {@link DEFAULT_BRAND_NAME}.
   */
  protected readonly brandName = DEFAULT_BRAND_NAME;

  protected onError(): void {
    this.failed.set(true);
  }
}
