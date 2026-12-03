import { Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

import { StoreLogo } from '../../widgets/store-logo/store-logo';
import { StorefrontFooter } from '../../widgets/storefront-footer/storefront-footer';
import { SHELL_CONTAINER } from '../shell.layout';

/**
 * Structure for pages reachable without a session: sign-in, static content, not-found,
 * anonymous merchant pages, and the public token-based payment flow.
 *
 * Intentionally plain. This markup is meant to be edited directly in a copied client
 * project - change the brand, rearrange the header, restyle it - rather than driven by
 * settings. There is no `headerVariant` and there never should be.
 *
 * It shares `SHELL_CONTAINER` with the secure shell so the brand, the page title and
 * the footer line up. Before Phase 17 this shell centred its own narrower container
 * while the pages inside centred theirs, and sign-in and payment visibly did not align
 * with the brand above them.
 *
 * No navigation and no account controls: everything here is reachable without a
 * session, and the payment route in particular must not grow a session dependency.
 *
 * ## Merchant branding, chosen by the session
 *
 * The brand and the footer are the same components the secure shell uses, so a store
 * configures them once. Since API 3.17.0 a signed-out visitor - including one reading an
 * anonymous `/pages/:slug` - reads the merchant's logo, footer menu and copyright through
 * `cms.get_public_config`, and a signed-in buyer who lands here, on the payment route for
 * instance, reads the authenticated endpoint instead. A store that has configured nothing
 * falls back to the application wordmark and to no footer element at all.
 *
 * ## The footer carries only the merchant's links (Phase 36C)
 *
 * It used to open with a hardcoded `Terms` anchor pointing at a local placeholder page.
 * That placeholder held no merchant content and no application terms of service, and a
 * merchant could not edit it - while the footer menu beside it could already publish a
 * real terms page as a Storefront Page. Two mechanisms for one job, one of which did not
 * work, so the anchor, its route and its component are gone and `/terms` is not found.
 */
@Component({
  selector: 'app-public-shell',
  imports: [RouterLink, RouterOutlet, StoreLogo, StorefrontFooter],
  template: `
    <div data-testid="public-shell" class="flex min-h-dvh flex-col bg-white text-slate-900">
      <header class="border-b border-slate-200">
        <div [class]="headerClass">
          <a
            routerLink="/"
            class="text-lg font-semibold tracking-tight"
            data-testid="public-brand-link"
            ><yob-store-logo
          /></a>
        </div>
      </header>

      <main [class]="mainClass" data-testid="page-main">
        <router-outlet />
      </main>

      <footer class="mt-auto border-t border-slate-200" data-testid="shell-footer">
        <div [class]="footerClass">
          <!-- The merchant's own footer, shared with the secure shell. Renders no
               element when the store has configured neither menu nor copyright. -->
          <yob-storefront-footer />
        </div>
      </footer>
    </div>
  `,
})
export class PublicShell {
  protected readonly headerClass = `${SHELL_CONTAINER} flex min-h-16 flex-wrap items-center gap-x-6 gap-y-2 py-2`;
  protected readonly mainClass = `${SHELL_CONTAINER} flex-1 py-8 sm:py-10`;
  /**
   * A column, matching the secure shell's footer, so the two line up. Since Phase 36C the
   * merchant's footer is the only thing in it, and with nothing configured that renders no
   * element at all - which is a footer bar with nothing but its border, as intended.
   */
  protected readonly footerClass = `${SHELL_CONTAINER} flex flex-col gap-y-3 py-6 text-sm text-slate-600`;
}
