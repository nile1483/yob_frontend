import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';

import type { MenuItemDto } from '../../domains/content/contracts/cms.types';
import { CmsApi } from '../../domains/content/data/cms.api';
import { DestinationLink } from '../../domains/content/parts/destination-link';
import { StoreConfigStore } from '../../domains/content/state/store-config.store';

/**
 * The merchant's footer: a configured menu, a configured copyright line, or neither.
 *
 * Shared by both shells so a store configures one footer, not two. The secure shell keeps
 * its own "Ordering for" line above this, because that is application chrome and this is
 * merchant configuration. The public shell's footer is this component alone: the hardcoded
 * `Terms` anchor that used to sit above it went in Phase 36C.
 *
 * ## It renders nothing at all when nothing is configured
 *
 * Not an empty container, not a spacer, not a rule: no element. An unconfigured store's
 * footer is byte-identical to the one it had before this component existed, which is the
 * whole backward-compatibility claim of Phase 35B. The same is true of each half
 * independently - a store with only a copyright gets no empty menu row.
 *
 * ## Top level only, and no dropdown
 *
 * `cms.get_menu` answers with the identical nested tree the header renders, and the
 * agreed footer presentation is Angular's to decide: one centred row that wraps, with no
 * dropdown, no accordion and no columns. So `children` is **ignored here** rather than
 * requested in a flattened shape - the backend has one menu projection and this is one
 * of its two renderings.
 *
 * A top-level **group** is skipped entirely. A group carries no destination and exists
 * only to hold the children a footer does not draw, so rendering its label would put a
 * word in the footer that goes nowhere and promises a menu that never opens. An ordinary
 * item whose destination went away is still rendered, inert, because the contract says a
 * null destination and an unpublishable target look the same.
 *
 * Order is the merchant's, and nothing here sorts.
 *
 * ## One request, and only when there is a key
 *
 * `footer_menu` is a `menu_key` from the store config, handed to the menu endpoint that
 * matches the shell that read it - there is no footer-specific menu *model* and the
 * header's own `MenuStore` is untouched, so the two menus cannot interfere with each
 * other. While the key is `null` the resource stays idle and **no request is made**.
 *
 * `menu_not_found` is how a merchant disables a footer menu while leaving the setting
 * pointed at it, so a failed load renders no footer menu and no error.
 *
 * ## Two menu endpoints, chosen by the session (Phase 35B, API 3.17.0)
 *
 * ```text
 * authenticated   cms.get_menu          any enabled menu
 * anonymous       cms.get_public_menu   only menus the merchant designated public
 * ```
 *
 * Both answer the identical tree, so the renderer below is unchanged and knows nothing
 * about which one replied. The audience comes from `StoreConfigStore` rather than being
 * re-derived from the session here, which is what guarantees the menu endpoint can never
 * disagree with the config endpoint the key arrived from - asking `get_public_menu` for a
 * key that came out of the authenticated config would be refused.
 *
 * **The header menu is never requested anonymously.** `get_public_menu` authorises only
 * the designated footer menu, and this component only ever passes `footer_menu`; the
 * merchant's category navigation stays behind the application gate, which is the whole
 * reason the backend did not simply open `get_menu`.
 */
@Component({
  selector: 'yob-storefront-footer',
  imports: [DestinationLink],
  template: `
    @if (hasContent()) {
      <div class="flex flex-col items-center gap-y-2" data-testid="storefront-footer">
        @if (menuItems().length > 0) {
          <nav aria-label="Footer" data-testid="footer-menu">
            <!-- Centred and horizontal, wrapping on a narrow screen rather than
                 scrolling: a footer is read, not navigated along. -->
            <ul class="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
              @for (item of menuItems(); track $index) {
                <li data-testid="footer-menu-item" [attr.data-label]="item.label">
                  <app-destination-link
                    [destination]="item.destination"
                    linkClass="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
                  >
                    {{ item.label }}
                  </app-destination-link>
                </li>
              }
            </ul>
          </nav>
        }

        @if (copyright(); as line) {
          <!-- Interpolated, never bound as markup. A merchant types text here; whatever
               they type stays text. -->
          <p class="text-center" data-testid="footer-copyright">{{ line }}</p>
        }
      </div>
    }
  `,
})
export class StorefrontFooter {
  private readonly cms = inject(CmsApi);
  private readonly store = inject(StoreConfigStore);

  /** The resolved footer line, or `null`. `{year}` is already substituted. */
  protected readonly copyright = this.store.footerCopyright;

  /**
   * The footer menu, requested only once a key exists.
   *
   * `params` returning `undefined` keeps the resource idle, which is what makes "no
   * footer menu configured" cost nothing rather than cost a request that 404s.
   */
  private readonly menu = rxResource({
    params: () => {
      const key = this.store.footerMenuKey();
      const audience = this.store.audience();
      return key === null || audience === null ? undefined : { key, audience };
    },
    stream: ({ params }) =>
      params.audience === 'customer'
        ? this.cms.getMenu(params.key)
        : this.cms.getPublicMenu(params.key),
  });

  /**
   * The items to draw: top level, groups removed, merchant order preserved.
   *
   * Guarded with `hasValue()` because `resource.value()` rethrows while the resource is
   * in an error state - and `menu_not_found` is an ordinary state here, not a fault.
   */
  protected readonly menuItems = computed<readonly MenuItemDto[]>(() => {
    if (!this.menu.hasValue()) {
      return [];
    }
    return this.menu.value().items.filter((item) => item.type !== 'group');
  });

  /** Whether there is anything to show. Decides the element, not just its contents. */
  protected readonly hasContent = computed(
    () => this.menuItems().length > 0 || this.copyright() !== null,
  );
}
