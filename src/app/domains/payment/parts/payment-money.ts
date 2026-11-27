import { CurrencyPipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';

import type { PaymentMoneyDto } from '../contracts/payment.types';

/**
 * The money, as the server states it.
 *
 * ## No arithmetic, anywhere
 *
 * Every figure is rendered straight from `money`. Not one is derived - including
 * `remaining`, which today happens to equal requested minus collected. The moment an
 * invoice is part-settled outside YOB, `payable_now` is clamped by the document's own
 * ceiling and arithmetic that looked equivalent starts disagreeing with the server
 * about how much may be paid. On a payment screen that disagreement is a charge for
 * the wrong amount, so the subtraction is simply never written.
 *
 * ## Which rows appear
 *
 * An untouched obligation shows one number. Showing "collected: 0" and "remaining:
 * full amount" beside "requested: full amount" is three ways of saying the same thing,
 * and it buries the one figure that matters. So the collected and remaining rows
 * appear only once money has actually been collected, and `payable_now` appears only
 * when it differs from the headline - which is exactly when the payer needs to know
 * the two are not the same.
 */
@Component({
  selector: 'app-payment-money',
  imports: [CurrencyPipe],
  template: `
    <dl class="flex flex-col gap-2 text-sm" data-testid="payment-money">
      <div class="flex justify-between gap-4">
        <dt class="text-slate-600" i18n="@@payment.money.requested">Amount requested</dt>
        <dd class="font-medium tabular-nums" data-testid="payment-money-requested">
          {{ money().requested_amount | currency: money().currency }}
        </dd>
      </div>

      @if (hasCollected()) {
        <div class="flex justify-between gap-4 text-green-900">
          <dt i18n="@@payment.money.collected">Received</dt>
          <dd class="font-medium tabular-nums" data-testid="payment-money-collected">
            {{ money().collected_amount | currency: money().currency }}
          </dd>
        </div>

        <div class="flex justify-between gap-4">
          <dt class="text-slate-600" i18n="@@payment.money.remaining">Remaining</dt>
          <dd class="font-medium tabular-nums" data-testid="payment-money-remaining">
            {{ money().remaining_amount | currency: money().currency }}
          </dd>
        </div>
      }

      <!-- The single number a pay button may ever act on, so it is the largest thing
           here whenever it is shown at all. -->
      @if (showPayableNow()) {
        <div
          class="mt-1 flex items-baseline justify-between gap-4 border-t border-slate-200 pt-3"
        >
          <dt class="text-base font-semibold" i18n="@@payment.money.payableNow">Payable now</dt>
          <dd
            class="text-xl font-semibold tabular-nums"
            data-testid="payment-money-payable-now"
          >
            {{ money().payable_now | currency: money().currency }}
          </dd>
        </div>
      }
    </dl>
  `,
})
export class PaymentMoney {
  readonly money = input.required<PaymentMoneyDto>();

  protected readonly hasCollected = computed(() => this.money().collected_amount > 0);

  /**
   * Shown when it is not simply the requested amount repeated.
   *
   * Two cases make it differ: money already collected, and a reference ceiling that
   * clamps what this link may take. Either way the payer is about to be charged
   * something other than the headline figure, and must see which.
   */
  protected readonly showPayableNow = computed(() => {
    const money = this.money();
    return money.payable_now > 0 && money.payable_now !== money.requested_amount;
  });
}
