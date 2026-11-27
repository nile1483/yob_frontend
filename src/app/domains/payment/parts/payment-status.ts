import { Component, computed, input } from '@angular/core';

import { Badge } from '../../../design/badge/badge';
import type { PaymentStateDto } from '../contracts/payment.types';
import {
  collectionStatusGuidance,
  collectionStatusLabel,
  collectionStatusTone,
} from '../payment-state';

/**
 * Where this obligation stands, in words first.
 *
 * The badge carries the status and the sentence below it says what the payer can do
 * about it. Colour is never the message - `collectionStatusTone` only reinforces a word
 * that is already on screen.
 *
 * Rendered for every state, including `Unpaid`: a payer arriving at a fresh link should
 * see what the server thinks, not an absence they have to infer from the presence of a
 * pay button.
 */
@Component({
  selector: 'app-payment-status',
  imports: [Badge],
  template: `
    <section
      class="rounded-lg border border-slate-200 p-4"
      aria-labelledby="payment-status-heading"
      data-testid="payment-status"
      [attr.data-collection-status]="state().collection_status"
      [attr.data-payable]="state().is_payable"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="payment-status-heading"
          class="text-sm font-medium text-slate-600"
          i18n="@@payment.status.heading"
        >
          Payment status
        </h2>

        <app-badge [tone]="tone()" data-testid="payment-status-label">{{ label() }}</app-badge>
      </div>

      @if (guidance(); as text) {
        <!-- Announced politely: the status can change under the payer after a reload
             following a provider round trip, and it is information rather than an
             interruption. -->
        <p class="mt-2 text-sm text-slate-600" aria-live="polite" data-testid="payment-status-guidance">
          {{ text }}
        </p>
      }
    </section>
  `,
})
export class PaymentStatus {
  readonly state = input.required<PaymentStateDto>();

  protected readonly label = computed(() => collectionStatusLabel(this.state().collection_status));
  protected readonly tone = computed(() => collectionStatusTone(this.state().collection_status));
  protected readonly guidance = computed(() =>
    collectionStatusGuidance(this.state().collection_status),
  );
}
