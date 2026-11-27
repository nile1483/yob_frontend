import type { BadgeTone } from '../../design/badge/badge';
import type { PaymentCollectionStatus } from './contracts/payment.types';

/**
 * Turning a YOB **collection** status into something a payer should read.
 *
 * Shared by the payment page and the Pending Payments list, for the same reason
 * `orders.status.ts` is shared: two screens showing one obligation must not describe it
 * differently.
 *
 * ## This is collection, not accounting
 *
 * Phase 34 records money against a Payment Request without posting any accounting
 * entry - no Payment Entry, no Journal Entry, nothing in the ledger, by design. So
 * nothing here may imply bookkeeping has happened. There is deliberately no "posted",
 * "settled to accounts" or "invoice cleared" wording: the vocabulary stops at what YOB
 * actually knows, which is how much it has collected.
 *
 * ## Every published value is handled
 *
 * The enum is closed in the contract (eight values, `PaymentState.collection_status`),
 * and all eight are mapped here rather than defaulted. A `default` arm remains as a
 * guard against a future server value, and it says nothing a payer could act on
 * wrongly.
 */

/** Buyer-facing wording for a collection status. */
export function collectionStatusLabel(status: PaymentCollectionStatus | string): string {
  switch (status) {
    case 'Unpaid':
      return $localize`:@@payment.state.unpaid:Payment due`;
    case 'Partially Paid':
      return $localize`:@@payment.state.partiallyPaid:Partly paid`;
    case 'Paid':
      return $localize`:@@payment.state.paid:Paid`;
    case 'Processing':
      return $localize`:@@payment.state.processing:Payment in progress`;
    case 'Awaiting Payment':
      // The Pay Later state: an order exists and no money has moved. Saying "awaiting
      // payment" rather than anything success-flavoured is the whole point.
      return $localize`:@@payment.state.awaitingPayment:Awaiting payment`;
    case 'Expired':
      return $localize`:@@payment.state.expired:Link expired`;
    case 'Failed':
      return $localize`:@@payment.state.failed:Payment not completed`;
    case 'Cancelled':
      return $localize`:@@payment.state.cancelled:Cancelled`;
    default:
      // Unreachable against 3.15.0. A neutral word beats echoing an internal one.
      return $localize`:@@payment.state.unknown:Payment status unavailable`;
  }
}

/**
 * The tone a collection-status badge should carry.
 *
 * Colour is redundant here - the badge always shows the word - so this is a scan aid,
 * not the meaning. Conservative on purpose: `Paid` is the only success, the two states
 * that stopped are `danger`, and everything still in flight stays neutral rather than
 * tinting five in-progress states five colours.
 */
export function collectionStatusTone(status: PaymentCollectionStatus | string): BadgeTone {
  switch (status) {
    case 'Paid':
      return 'success';
    case 'Cancelled':
    case 'Expired':
      return 'danger';
    case 'Failed':
      return 'warning';
    case 'Partially Paid':
    case 'Awaiting Payment':
      return 'info';
    default:
      return 'neutral';
  }
}

/**
 * A sentence explaining what the payer should expect, beside the status word.
 *
 * Only for states where the word alone leaves a reasonable person unsure what happened
 * or what to do. `Unpaid` gets nothing: the page already shows an amount and a pay
 * button, which says it better than a sentence would.
 */
export function collectionStatusGuidance(status: PaymentCollectionStatus | string): string | null {
  switch (status) {
    case 'Partially Paid':
      return $localize`:@@payment.guidance.partiallyPaid:Part of this amount has been received. The balance is shown below.`;
    case 'Processing':
      return $localize`:@@payment.guidance.processing:A payment for this request is already in progress. Please wait a moment before trying again.`;
    case 'Awaiting Payment':
      return $localize`:@@payment.guidance.awaitingPayment:Your order has been placed. No payment has been taken yet.`;
    case 'Paid':
      return $localize`:@@payment.guidance.paid:This request has been paid in full. Keep the reference below for your records.`;
    case 'Failed':
      return $localize`:@@payment.guidance.failed:The last payment attempt was not completed. Nothing has been charged.`;
    case 'Cancelled':
      return $localize`:@@payment.guidance.cancelled:This payment request was cancelled and can no longer be paid.`;
    case 'Expired':
      return $localize`:@@payment.guidance.expired:This payment link is no longer valid. Sign in to your account to find this order under Pending payments.`;
    default:
      return null;
  }
}

/**
 * Whether the page should show a receipt rather than a summary and a pay button.
 *
 * Driven by collected money plus the server's own `is_payable`, never by the status
 * word alone: a `Partially Paid` obligation has a receipt **and** a payable balance,
 * and must show both.
 */
export function isReceiptMode(collectedAmount: number, isPayable: boolean): boolean {
  return collectedAmount > 0 && !isPayable;
}
