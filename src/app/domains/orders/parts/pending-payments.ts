import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';

import { Alert } from '../../../design/alert/alert';
import { Badge } from '../../../design/badge/badge';
import { Button } from '../../../design/button/button';
import type { PendingPaymentEntryDto } from '../contracts/orders.types';
import { collectionStatusLabel, collectionStatusTone } from '../../payment/payment-state';

/**
 * What the buyer still owes, with a way back to each obligation.
 *
 * ## Presentational on purpose
 *
 * It takes rows and emits an intent. The request, the Pay Now call and the navigation
 * all live in the page, because the page needs the same rows to badge its order list -
 * and a self-fetching part would mean asking the server the same question twice on one
 * screen.
 *
 * ## Why rows that cannot be paid are still shown
 *
 * `payable` is false for an obligation the server will not start a payment for - one
 * mid-attempt, say. Hiding those would be worse than showing them: a buyer who knows
 * they owe money and sees nothing concludes the storefront has lost it. They render
 * with their status and without an action.
 *
 * ## No token touches this component
 *
 * The rows carry none, deliberately, and Pay Now asks for one per obligation on an
 * explicit click. Nothing here is told the credential at all.
 */
@Component({
  selector: 'app-pending-payments',
  imports: [Alert, Badge, Button, CurrencyPipe, DatePipe],
  template: `
    <section
      class="rounded-lg border border-amber-200 bg-amber-50/60 p-4"
      aria-labelledby="pending-payments-heading"
      data-testid="pending-payments"
    >
      <h2
        id="pending-payments-heading"
        class="text-base font-semibold text-slate-900"
        i18n="@@orders.pending.heading"
      >
        Pending payments
      </h2>
      <p class="mt-1 text-sm text-slate-700" i18n="@@orders.pending.lead">
        These orders are placed but not yet paid in full.
      </p>

      @if (failed()) {
        <div class="mt-3" data-testid="pending-payments-error">
          <app-alert tone="error">
            <span i18n="@@orders.pending.error"
              >We could not start that payment. Please try again.</span
            >
          </app-alert>
        </div>
      }

      <ul class="mt-3 flex flex-col divide-y divide-amber-200" data-testid="pending-payments-list">
        @for (entry of entries(); track entry.payment_request) {
          <li
            class="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-center sm:gap-4"
            data-testid="pending-payment-row"
            [attr.data-reference-doctype]="entry.reference_doctype"
          >
            <div class="min-w-0">
              <!-- break-all: document names are long unbroken tokens and would
                   otherwise push the row wider than a phone. -->
              <p class="font-medium break-all" data-testid="pending-payment-reference">
                {{ entry.reference_name }}
              </p>
              <p class="text-sm text-slate-600">
                <span data-testid="pending-payment-kind">{{ referenceLabel(entry) }}</span>
                @if (entry.date) {
                  <span data-testid="pending-payment-date">
                    · {{ entry.date | date: 'mediumDate' }}</span
                  >
                }
              </p>
            </div>

            <div class="sm:justify-self-start">
              <app-badge
                [tone]="statusTone(entry.collection_status)"
                data-testid="pending-payment-status"
              >
                {{ statusLabel(entry.collection_status) }}
              </app-badge>
            </div>

            <div class="flex flex-wrap items-center gap-3 sm:justify-self-end">
              <!-- The amount still owed, which is the number the buyer is deciding
                   about. The full requested amount would overstate what is due on a
                   part-paid obligation. -->
              <span class="font-semibold tabular-nums" data-testid="pending-payment-remaining">
                {{ entry.remaining_amount | currency: entry.currency }}
              </span>

              @if (entry.payable) {
                <button
                  yob-button
                  type="button"
                  [loading]="busyFor() === entry.payment_request"
                  [disabled]="busyFor() !== null"
                  (click)="payNow.emit(entry)"
                  data-testid="pending-payment-pay-now"
                  i18n="@@orders.pending.payNow"
                >
                  Pay now
                </button>
              }
            </div>
          </li>
        }
      </ul>
    </section>
  `,
})
export class PendingPayments {
  readonly entries = input.required<readonly PendingPaymentEntryDto[]>();

  /**
   * Which obligation is mid-request, if any.
   *
   * Every button is disabled while one is in flight, not just the one clicked: Pay Now
   * navigates away on success, and letting a second obligation be opened in the
   * meantime would leave the buyer on a payment page for a request they did not
   * choose last.
   */
  readonly busyFor = input<string | null>(null);

  readonly failed = input(false);

  readonly payNow = output<PendingPaymentEntryDto>();

  protected readonly count = computed(() => this.entries().length);

  protected statusLabel(status: string): string {
    return collectionStatusLabel(status);
  }

  protected statusTone(status: string) {
    return collectionStatusTone(status);
  }

  /**
   * What kind of document owes this, from the **canonical** field.
   *
   * `reference_doctype` is the discriminator the contract publishes for exactly this
   * purpose. Nothing here inspects the shape of `reference_name` to guess a type.
   */
  protected referenceLabel(entry: PendingPaymentEntryDto): string {
    switch (entry.reference_doctype) {
      case 'Sales Invoice':
        return $localize`:@@orders.pending.invoice:Invoice`;
      case 'Cart':
        return $localize`:@@orders.pending.cart:Cart`;
      default:
        return $localize`:@@orders.pending.order:Order`;
    }
  }
}
