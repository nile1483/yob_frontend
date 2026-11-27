import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';

import { Alert } from '../../../design/alert/alert';
import { Badge } from '../../../design/badge/badge';
import { EmptyState } from '../../../design/empty-state/empty-state';
import { PageHeader } from '../../../design/page-header/page-header';
import { Spinner } from '../../../design/spinner/spinner';
import type { PendingPaymentEntryDto } from '../contracts/orders.types';
import { OrdersApi } from '../data/orders.api';
import { orderStatusLabel, orderStatusTone } from '../orders.status';
import { PendingPayments } from '../parts/pending-payments';
import { ContentSlot } from '../../content/parts/content-slot';

/**
 * Order history.
 *
 * ## State decision: page-local, no store
 *
 * Same reasoning as Catalog. Orders are read-only, route-derived, and read by exactly
 * one page each - there is no second consumer that must agree with this one, and
 * nothing mutates. A store would owe a cache-invalidation policy for a problem that
 * does not exist. `rxResource` gives loading, error and value as signals and discards
 * the request with the page.
 *
 * ## A list, not a table
 *
 * Five fields per order, one of which is a long identifier. A desktop table would
 * force either a horizontal scroll or truncation on a 390px phone, and the data is not
 * something a buyer scans in columns. Each row is a real `<a>` wrapping the order -
 * not a clickable `div` with a click handler - so it is keyboard reachable, focusable
 * and openable in a new tab for free.
 *
 * ## Currency comes from the row
 *
 * Backend Phase 14.5 added `currency` to each row. The environment-default fallback
 * this page needed while the field was absent is gone: on a financial record, a
 * plausible-looking wrong currency is worse than an unformatted number.
 */
@Component({
  selector: 'app-orders-page',
  imports: [
    Alert,
    Badge,
    CurrencyPipe,
    DatePipe,
    EmptyState,
    PageHeader,
    PendingPayments,
    RouterLink,
    Spinner,
    ContentSlot,
  ],
  template: `
    <!-- Application band: full width outside, the storefront's one column inside.
         The hook is source-owned - a Content Placement can style its own band,
         but nothing a merchant configures reaches this page's own functionality. -->
    <section class="yob-page-section orders-section">
      <div class="yob-content-container">
        <app-page-header
          heading="Your orders"
          i18n-heading="@@orders.heading"
          lead="Everything you have ordered, most recent first."
          i18n-lead="@@orders.lead"
        />

        <!-- Above the history, because it is the only thing on this page a buyer may
             still need to act on. Renders nothing at all when there is nothing
             pending, rather than announcing an empty obligation list. -->
        @if (pendingEntries(); as pending) {
          <div class="mt-6">
            <app-pending-payments
              [entries]="pending"
              [busyFor]="payingFor()"
              [failed]="payFailed()"
              (payNow)="onPayNow($event)"
            />
          </div>
        }

      </div>
    </section>

    <!-- Merchant content for this route. The position is ours; what appears
         in it is the merchant's, and an empty slot renders nothing. -->
    <yob-content-slot routeKey="orders" slotKey="above_list" />

    <!-- Application band: full width outside, the storefront's one column inside.
         The hook is source-owned - a Content Placement can style its own band,
         but nothing a merchant configures reaches this page's own functionality. -->
    <section class="yob-page-section orders-section">
      <div class="yob-content-container">

        @if (orders.isLoading()) {
          <div class="mt-8 flex justify-center" data-testid="orders-loading">
            <app-spinner label="Loading your orders" i18n-label="@@orders.loading" />
          </div>
        } @else if (orders.error()) {
          <div class="mt-6" data-testid="orders-error">
            <app-alert tone="error">
              <span i18n="@@orders.error">We could not load your orders. Please try again.</span>
            </app-alert>
          </div>
        } @else if (isEmpty()) {
          <!-- No orders is a normal state for a new buyer, not a failure. -->
          <div class="mt-8" data-testid="orders-empty">
            <app-empty-state>
              <h2 emptyTitle i18n="@@orders.empty.title">You have no orders yet</h2>
              <p emptyBody i18n="@@orders.empty.body">Orders you place will appear here.</p>
              <a
                emptyAction
                routerLink="/catalog"
                class="underline underline-offset-4"
                i18n="@@orders.empty.action"
                >Browse the catalog</a
              >
            </app-empty-state>
          </div>
        } @else {
          <!-- A divided list rather than a stack of cards: these rows are the same kind of
               thing repeated, and a border around each one adds no information while making
               the page look like a settings screen. -->
          <ul
            class="mt-6 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200"
            data-testid="orders-list"
          >
            @for (order of orders.value(); track order.name) {
              <li>
                <!-- Fixed columns on desktop, so status and amount line up down the list
                     instead of floating after order numbers of different lengths. -->
                <a
                  [routerLink]="['/orders', order.name]"
                  class="grid gap-2 p-4 hover:bg-slate-50
                         sm:grid-cols-[minmax(0,1fr)_10rem_8rem] sm:items-center sm:gap-4"
                  data-testid="order-row"
                >
                  <span class="min-w-0">
                    <!-- break-all: order names are long unbroken tokens and would otherwise
                         push the row wider than a phone. -->
                    <span class="block font-medium break-all" data-testid="order-row-name">
                      {{ order.name }}
                    </span>
                    @if (order.transaction_date) {
                      <span class="mt-0.5 block text-sm text-slate-500" data-testid="order-row-date">
                        {{ order.transaction_date | date: 'mediumDate' }}
                      </span>
                    }
                  </span>

                  <!-- Status as words. Colour reinforces them and never replaces them. -->
                  <span class="flex flex-wrap items-center gap-2 sm:justify-self-start">
                    <app-badge [tone]="statusTone(order.status)" data-testid="order-row-status">
                      {{ statusLabel(order.status) }}
                    </app-badge>

                    <!-- The order's ERPNext status says nothing about collection - a
                         fully paid order can still read Draft - so an unpaid
                         obligation is marked separately, from the obligation itself. -->
                    @if (awaitsPayment(order.name)) {
                      <app-badge
                        tone="warning"
                        data-testid="order-row-pending-payment"
                        i18n="@@orders.row.paymentDue"
                        >Payment due</app-badge
                      >
                    }
                  </span>

                  <span
                    class="font-semibold tabular-nums sm:justify-self-end"
                    data-testid="order-row-total"
                  >
                    {{ order.grand_total | currency: order.currency }}
                  </span>
                </a>
              </li>
            }
          </ul>
        }

      </div>
    </section>
    <yob-content-slot routeKey="orders" slotKey="below_list" />
  `,
})
export class OrdersPage {
  private readonly api = inject(OrdersApi);
  private readonly router = inject(Router);

  protected readonly orders = rxResource({ stream: () => this.api.getOrders() });

  /**
   * The buyer's unpaid obligations (API 3.15.0).
   *
   * A second, independent request rather than a field on the order rows, because
   * `get_orders` publishes no payment information at all - and an obligation need not
   * correspond to an order in this list, since an invoice-backed one never will.
   *
   * A failure here is deliberately not surfaced: the order history is the page's
   * purpose and must still render. The section simply does not appear.
   */
  protected readonly pending = rxResource({ stream: () => this.api.getPendingPayments() });

  /** Which obligation has a Pay Now request in flight. */
  protected readonly payingFor = signal<string | null>(null);
  protected readonly payFailed = signal(false);

  /** Distinguishes "no orders" from "not loaded yet". */
  protected readonly isEmpty = computed(() => (this.orders.value() ?? []).length === 0);

  /**
   * Null, not an empty array, when there is nothing to show - the section is hidden.
   *
   * Guarded with `hasValue()` rather than reading `value()` directly, because a
   * resource in an error state **throws** from `value()`. Without the guard a failed
   * obligations request would take the order history down with it, which is exactly
   * what this page must not do.
   */
  protected readonly pendingEntries = computed(() => {
    if (!this.pending.hasValue()) {
      return null;
    }

    const entries = this.pending.value();
    return entries.length > 0 ? entries : null;
  });

  /**
   * Order names with an obligation still owing.
   *
   * Matched on the **canonical** `reference_name`, and only for rows whose
   * `reference_doctype` is a Sales Order: an invoice obligation's name would never
   * match an order row, and comparing them regardless would badge the wrong row the
   * day a number format is shared.
   */
  private readonly awaitingOrderNames = computed(() => {
    const entries = this.pending.hasValue() ? this.pending.value() : [];

    return new Set(
      entries
        .filter((entry) => entry.reference_doctype === 'Sales Order')
        .map((entry) => entry.reference_name),
    );
  });

  protected awaitsPayment(orderName: string): boolean {
    return this.awaitingOrderNames().has(orderName);
  }

  /**
   * Reopen an existing obligation.
   *
   * The server resolves the path - including rotating an expired credential on the
   * same Payment Request - and this navigates to it **as given**. No URL is composed
   * from the token, and no new checkout is started: starting one would create a second
   * order for money the buyer already owes once.
   */
  protected onPayNow(entry: PendingPaymentEntryDto): void {
    if (this.payingFor() !== null) {
      return;
    }

    this.payingFor.set(entry.payment_request);
    this.payFailed.set(false);

    this.api.getPaymentLink(entry.payment_request).subscribe({
      next: (link) => {
        this.payingFor.set(null);
        void this.router.navigateByUrl(link.payment_url);
      },
      error: () => {
        this.payingFor.set(null);
        this.payFailed.set(true);
        // The obligation may have been settled or closed since the list was read, so
        // the list is re-read rather than left showing an action that just failed.
        this.pending.reload();
      },
    });
  }

  protected statusLabel(status: string): string {
    return orderStatusLabel(status);
  }

  protected statusTone(status: string) {
    return orderStatusTone(status);
  }
}
