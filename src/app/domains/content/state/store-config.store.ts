import { Service, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import type { Observable } from 'rxjs';

import { mediaUrl } from '../../../foundation/media/media-url';
import { SessionStore } from '../../../foundation/session/session.store';
import { resolveCopyright, type StoreBrandingDto } from '../contracts/store-config.types';
import { CmsApi } from '../data/cms.api';

/**
 * Which config endpoint the current session is entitled to read.
 *
 * `null` means "not yet decided" - the session has not resolved - and nothing is
 * requested while that is the case.
 */
export type StoreConfigAudience = 'public' | 'customer';

/**
 * The merchant's store settings: branding and footer configuration, for whichever shell
 * is rendering.
 *
 * ## Why this is a store
 *
 * One response, read in four unrelated places - the header logo, the browser tab's icon,
 * the footer copyright and the footer menu's key - across two shells. Fetching per consumer would ask the
 * backend three times on every page for a payload the contract calls
 * customer-independent. Two consumers of one dataset is this project's stated trigger
 * for a store; this has three.
 *
 * ## One store, two endpoints (Phase 35B, API 3.17.0)
 *
 * ```text
 * session            endpoint                    carries
 * authenticated      cms.get_config              everything, branding included
 * guest / failed     cms.get_public_config        exactly the five branding keys
 * unresolved         nothing requested            -
 * ```
 *
 * It is **one** store rather than a public one and an authenticated one because the
 * fields the storefront's chrome reads are the same ones whichever endpoint answered -
 * see `StoreBrandingDto`. A second store would have meant two sources of truth for the
 * same logo, and a shell that had to know which one to ask.
 *
 * ## The session drives it, not a `load()` call
 *
 * The audience is a `computed` over `SessionStore`, and the config is an `rxResource`
 * keyed on it. That is what makes every transition fall out for free rather than needing
 * to be wired:
 *
 * - **sign-in** flips the key to `customer`, so the authenticated config replaces the
 *   public one with no caller doing anything;
 * - **sign-out** flips it back to `public`, and because a resource resets its value when
 *   its params change, **no authenticated-only field survives the transition** - there is
 *   no stale `default_price_list` sitting in a signal for the next visitor;
 * - **navigation** changes nothing, so it costs nothing: the key is a stable string and
 *   the resource does not refetch while it stays the same. One request per audience;
 * - **a slow response cannot overwrite a newer session.** The resource unsubscribes the
 *   in-flight request when the key changes, which aborts it, so an authenticated config
 *   that was still in flight when the buyer signed out can never land on the guest shell.
 *   This matters because the two responses have different *shapes*, not just values.
 *
 * ## An unresolved session reads the public config
 *
 * `status` is `unknown` both before `restore()` has run and after it has failed, and the
 * two must behave differently: the first has to wait, or every cold load would fetch the
 * public config and then immediately refetch the authenticated one. So an unresolved
 * session is told apart by `restoreError`, and only a *failed* restore falls through to
 * the public config - which is right, because that endpoint needs no session and a
 * backend outage is no reason for the shell to lose its brand.
 *
 * ## Failure is quiet on purpose
 *
 * If the config cannot be loaded the storefront keeps its own default brand and renders
 * no footer menu or copyright - exactly what an unconfigured store looks like. An error
 * banner across every page, for decoration the buyer did not ask for, would be worse than
 * the absence. Nothing here retries.
 */
@Service()
export class StoreConfigStore {
  private readonly api = inject(CmsApi);
  private readonly session = inject(SessionStore);

  /**
   * Which column of the contract this session may read, or `null` while undecided.
   *
   * Read by the footer too, so the menu endpoint it picks can never disagree with the
   * config endpoint the key came from.
   */
  readonly audience = computed<StoreConfigAudience | null>(() => {
    if (this.session.isAuthenticated()) {
      return 'customer';
    }

    if (this.session.isGuest()) {
      return 'public';
    }

    // Unresolved. A *failed* restore is a decided answer - there is no session, and the
    // public endpoint does not need one. Anything else is still in flight.
    return this.session.restoreError() === null ? null : 'public';
  });

  private readonly resource = rxResource({
    params: () => {
      const audience = this.audience();
      return audience === null ? undefined : { audience };
    },
    stream: ({ params }) => this.load(params.audience),
  });

  /**
   * The branding the current shell may show, or `null` before a response has arrived.
   *
   * Narrowed to {@link StoreBrandingDto} deliberately, even when the authenticated
   * endpoint answered with more: the chrome reads these five fields and nothing else, and
   * a wider type here would invite a consumer to reach for a field the public shell
   * cannot supply.
   *
   * Guarded with `hasValue()` because `resource.value()` rethrows while the resource is
   * in an error state, and a failed config is an ordinary state here.
   */
  readonly branding = computed<StoreBrandingDto | null>(() =>
    this.resource.hasValue() ? this.resource.value() : null,
  );

  readonly isLoading = this.resource.isLoading;

  /** True when the config could not be loaded. Consumers render their defaults. */
  readonly hasFailed = computed(() => this.resource.status() === 'error');

  /**
   * The configured logo path, or `null`.
   *
   * Passed through `mediaUrl()` like every other backend image path, which turns a
   * cleared `Attach Image`'s empty string into a real absence instead of an `src=""`
   * that re-requests the current page and then fails as an image.
   *
   * **Never prefixed with an origin.** The value is site-relative and same-origin by
   * design, and that is what lets one build serve any deployment. A logo the backend
   * refused to publish arrives as `null` and is simply absent - Angular adds no
   * file-security check of its own.
   */
  readonly storeLogo = computed(() => mediaUrl(this.branding()?.store_logo));

  /**
   * The configured favicon path, or `null` (API 3.19.0).
   *
   * The same treatment as {@link storeLogo}, for the same reasons: `mediaUrl()` turns a
   * cleared attachment's `''` into a real absence, the path is used **unprefixed**, and a
   * favicon the backend refused to publish arrives as `null`. `null` means the storefront
   * keeps its bundled icon.
   *
   * Exposed as a path rather than applied here: writing to `document` is not a store's
   * job, and `StoreFavicon` owns that. Independent of the logo - a merchant may set
   * either, both or neither.
   */
  readonly storeFavicon = computed(() => mediaUrl(this.branding()?.store_favicon));

  /** The store's own name, for the logo's accessible name. */
  readonly storeName = computed(() => this.branding()?.store_name ?? null);

  /**
   * The footer line with `{year}` resolved, or `null` when nothing is configured.
   *
   * Resolved here rather than in the template so the token rule lives in one place, and
   * so a blank value and an unconfigured one are already the same answer by the time any
   * component sees it.
   */
  readonly footerCopyright = computed(() => resolveCopyright(this.branding()?.footer_copyright));

  /**
   * The `menu_key` of the footer menu, or `null`.
   *
   * A key for the menu endpoint matching {@link audience}, never a docname, and entirely
   * independent of the header's menu: nothing here touches `MenuStore`, and a store may
   * configure one, both or neither.
   */
  readonly footerMenuKey = computed(() => {
    const key = this.branding()?.footer_menu;
    if (typeof key !== 'string') {
      return null;
    }
    const trimmed = key.trim();
    return trimmed === '' ? null : trimmed;
  });

  /**
   * One audience's config.
   *
   * The failure is deliberately **not** caught here. `YobApiClient` has already
   * normalised it to a `YobApiError`, so nothing raw can reach a template; letting it
   * settle the resource into its error state is what makes {@link hasFailed} mean
   * something, and every consumer reads {@link branding}, which answers `null` either
   * way. A failed load and an unconfigured store therefore look identical on screen,
   * which is correct - a buyer cannot act on the difference.
   */
  private load(audience: StoreConfigAudience): Observable<StoreBrandingDto> {
    return audience === 'customer' ? this.api.getConfig() : this.api.getPublicConfig();
  }
}
