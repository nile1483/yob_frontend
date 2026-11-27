import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, input } from '@angular/core';

import type { PaymentReceiptEntryDto } from '../contracts/payment.types';

/**
 * What has been collected against this obligation.
 *
 * ## Why this page can exist at all
 *
 * Before Phase 34 a settled token was revoked, so a paid link answered
 * `checkout_token_invalid` and the page could only apologise. The link now persists and
 * renders this instead - which is why `payment-error-message.ts` no longer has to guess
 * whether "invalid" means "you already paid".
 *
 * ## Every field here is the server's, already made safe
 *
 * `reference` arrives **truncated** (`pay_…vFDc`) and is printed as given. Nothing is
 * reassembled, no signature or raw provider payload is published, and the page does not
 * ask for a fuller reference than a payer is entitled to.
 *
 * A manual collection is labelled as recorded by the merchant rather than dressed up as
 * an online payment: the two mean different things to someone reconciling a balance.
 */
@Component({
  selector: 'app-payment-receipt',
  imports: [CurrencyPipe, DatePipe],
  template: `
    <section
      class="rounded-lg border border-slate-200 p-4"
      aria-labelledby="payment-receipt-heading"
      data-testid="payment-receipt"
    >
      <h2
        id="payment-receipt-heading"
        class="text-base font-semibold text-slate-900"
        i18n="@@payment.receipt.heading"
      >
        Payments received
      </h2>

      <ul class="mt-3 flex flex-col divide-y divide-slate-200">
        @for (entry of entries(); track $index) {
          <li class="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3" data-testid="payment-receipt-entry">
            <div class="min-w-0">
              <p class="font-medium" data-testid="payment-receipt-source">{{ sourceLabel(entry) }}</p>

              @if (entry.paid_on) {
                <p class="text-sm text-slate-600" data-testid="payment-receipt-date">
                  {{ entry.paid_on | date: 'mediumDate' }}
                </p>
              }

              @if (entry.reference) {
                <!-- break-all: a provider reference is an unbroken token and would
                     otherwise widen the row past a phone. -->
                <p class="text-sm break-all text-slate-600" data-testid="payment-receipt-reference">
                  <ng-container i18n="@@payment.receipt.reference">Reference</ng-container>:
                  {{ entry.reference }}
                </p>
              }
            </div>

            <p class="shrink-0 font-semibold tabular-nums" data-testid="payment-receipt-amount">
              {{ entry.amount | currency: entry.currency }}
            </p>
          </li>
        }
      </ul>
    </section>
  `,
})
export class PaymentReceipt {
  readonly entries = input.required<readonly PaymentReceiptEntryDto[]>();

  /**
   * How the payment was taken, naming the method when the server supplied one.
   *
   * The provider's own method word (`upi`, `card`) is shown as given rather than
   * translated - it is what the payer saw at the provider, and mapping it here would
   * invent a vocabulary the server does not use.
   */
  protected sourceLabel(entry: PaymentReceiptEntryDto): string {
    const online = entry.source === 'Razorpay';

    if (entry.method === null || entry.method === '') {
      return online
        ? $localize`:@@payment.receipt.online:Paid online`
        : $localize`:@@payment.receipt.manual:Recorded by us`;
    }

    return online
      ? $localize`:@@payment.receipt.onlineMethod:Paid online (${entry.method}:method:)`
      : $localize`:@@payment.receipt.manualMethod:Recorded by us (${entry.method}:method:)`;
  }
}

/** Kept beside the component so a caller can ask whether there is anything to show. */
export function hasReceiptEntries(
  entries: readonly PaymentReceiptEntryDto[] | undefined,
): entries is readonly PaymentReceiptEntryDto[] {
  return entries !== undefined && entries.length > 0;
}
