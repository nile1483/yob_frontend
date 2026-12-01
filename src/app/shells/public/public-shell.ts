import { Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

import { StoreLogo } from '../../widgets/store-logo/store-logo';
import { StorefrontFooter } from '../../widgets/storefront-footer/storefront-footer';
import { SHELL_CONTAINER } from '../shell.layout';

/**
 * Structure for pages reachable without a session: sign-in, legal/static content,
 * not-found, and the public token-based payment flow.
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
 * ## Merchant branding is mostly absent here, and that is the backend's rule
 *
 * The brand and the footer are the same components the secure shell uses, so a store
 * configures them once. But `cms.get_config` requires a session, so for a signed-out
 * visitor - including one reading an anonymous `/pages/:slug` - there is no logo, no
 * footer menu and no copyright to render, and both components fall back to exactly what
 * this shell drew before Phase 35B. A signed-in buyer who lands here, on the payment
 * route for instance, does see them.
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
          <!-- The application's own footer line keeps the row it always had. The
               merchant's footer, when there is one, sits centred beneath it. -->
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a routerLink="/terms" class="underline underline-offset-4">Terms</a>
          </div>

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
   * A column since Phase 35B, so the merchant's footer can sit under the application's
   * own line. With nothing configured the merchant footer renders no element at all, and
   * a one-row column looks exactly like the row this replaced.
   */
  protected readonly footerClass = `${SHELL_CONTAINER} flex flex-col gap-y-3 py-6 text-sm text-slate-600`;
}
