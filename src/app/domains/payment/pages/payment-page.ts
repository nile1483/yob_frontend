import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';

import { Alert } from '../../../design/alert/alert';
import { Button } from '../../../design/button/button';
import { Spinner } from '../../../design/spinner/spinner';
import { PageHeader } from '../../../design/page-header/page-header';
import { normalizeYobFailure } from '../../../foundation/network/yob-api-error';
import {
  isCartBacked,
  isRazorpayOrder,
  type PaymentCheckoutDto,
  type PaymentMethodDto,
  type ProcessPaymentDto,
  type RazorpayOrderDto,
} from '../contracts/payment.types';
import { PaymentApi } from '../data/payment.api';
import {
  paymentFailure,
  razorpayUnavailableMessage,
  type PaymentFailure,
} from '../payment-error-message';
import { PaymentMethodList } from '../parts/payment-method-list';
import { PaymentMoney } from '../parts/payment-money';
import { PaymentReceipt } from '../parts/payment-receipt';
import { PaymentStatus } from '../parts/payment-status';
import { PaymentSummary } from '../parts/payment-summary';
import {
  RazorpayCheckout,
  RazorpayUnavailableError,
  type RazorpayHandlerResponse,
} from '../razorpay/razorpay-checkout';

/** What just happened in this session, shown once above the authoritative state. */
type ActionNotice = 'order-placed' | 'payment-received';

/**
 * The public payment **and status** page.
 *
 * ## Source-agnostic by construction
 *
 * `get_checkout_data` answers with a cart, a Sales Order, a Sales Invoice or - for a
 * closed obligation whose source can no longer be read - a reference and nothing else.
 * The *same* token can answer differently on a later load, because `process_payment`
 * commits the cart to an order and the obligation moves with it. A buyer who dismisses
 * the Razorpay modal and reloads sees the order-backed shape. That is normal operation.
 *
 * Nothing here assumes a cart exists, and nothing branches on `source_kind` to decide
 * what to render: the parts take whichever shape arrived. What the page *does* branch
 * on is `state`, because that is what decides whether this is a payment screen or a
 * status screen.
 *
 * ## The one rule, and where it is enforced
 *
 * > Render a payment action only when `state.is_payable`, and only for
 * > `money.payable_now`.
 *
 * Both halves live in `canPay` and `app-payment-money` respectively. The server already
 * forces `payment_methods` to empty when payment is not allowed, so the method loop
 * would degrade on its own - the explicit check is there because a pay button is a
 * financial action and "it happens to render nothing" is not a guarantee.
 *
 * Which methods appear is **never** inferred. Pay Later shows up because the server
 * listed it; after one settled Razorpay collection the gateway disappears from the list
 * because a Payment Request carries exactly one provider order, and that is the
 * server's decision to make. A client that reasoned about either would eventually
 * offer a payment the backend must refuse.
 *
 * ## After a payment, the server is asked again
 *
 * Neither Pay Later nor a verified Razorpay payment paints its own terminal screen any
 * more. Both reload the obligation and let the authoritative `state` render - which is
 * what makes a settled link a persistent receipt instead of a client-side guess that
 * disagrees with the backend after a refresh. The only thing the page remembers is a
 * one-line notice saying what the buyer just did.
 *
 * ## The token
 *
 * Bound from the route parameter and passed to the two calls that need it. It is not
 * copied into state, not stored, not logged, and never put into an error message. The
 * URL carries it because that is the designed bearer credential.
 *
 * ## State is page-local
 *
 * There is no payment store. This page is the only consumer, the data is derived from
 * the route, and it is discarded when the buyer leaves - the same reasoning that keeps
 * catalog listing state local. What needed care was not where the state lives but that
 * the three asynchronous steps cannot overlap; `busy` below is the single guard.
 */
@Component({
  selector: 'app-payment-page',
  imports: [
    PageHeader,
    Alert,
    Button,
    PaymentMethodList,
    PaymentMoney,
    PaymentReceipt,
    PaymentStatus,
    PaymentSummary,
    RouterLink,
    Spinner,
  ],
  template: `
    <!-- Left-aligned in the shared container, like every other page, so the brand in
         the header sits directly above the content rather than off to one side. -->
    <div class="w-full max-w-2xl" data-testid="payment-page">
      <app-page-header heading="Payment" i18n-heading="@@payment.heading" />

      @if (showSpinner()) {
        <div class="mt-8 flex justify-center" data-testid="payment-loading">
          <app-spinner label="Loading payment details" i18n-label="@@payment.loading" />
        </div>
      } @else if (loadFailure(); as failure) {
        <div class="mt-6" data-testid="payment-load-error">
          <app-alert tone="error">{{ failure.message }}</app-alert>

          @if (failure.kind === 'stale') {
            <!-- This page cannot issue a replacement obligation, so retrying here would
                 fail forever. Checkout is the only place that can. -->
            <a
              routerLink="/checkout"
              class="mt-4 inline-flex min-h-11 items-center justify-center rounded-md bg-slate-900
                     px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
              data-testid="payment-return-to-checkout"
              i18n="@@payment.returnToCheckout"
            >
              Return to checkout
            </a>
          }

          @if (failure.kind === 'link-unusable') {
            <!-- An expired or unusable credential can legitimately be replaced on the
                 SAME obligation, but only through the authenticated account area -
                 this page holds no session and must not pretend it can rotate one. -->
            <a
              routerLink="/orders"
              class="mt-4 inline-flex min-h-11 items-center justify-center rounded-md bg-slate-900
                     px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
              data-testid="payment-go-to-orders"
              i18n="@@payment.goToPendingPayments"
            >
              Find this in your orders
            </a>
          }
        </div>
      } @else if (checkout.value(); as data) {
        <div class="mt-6 flex flex-col gap-6">
          @if (notice(); as kind) {
            <div data-testid="payment-notice" [attr.data-notice]="kind">
              <app-alert [tone]="kind === 'payment-received' ? 'success' : 'info'">
                <span>{{ noticeMessage() }}</span>
              </app-alert>
            </div>
          }

          <app-payment-status [state]="data.state" />

          <app-payment-summary [data]="data" />

          <div class="rounded-lg border border-slate-200 p-4">
            <app-payment-money [money]="data.money" />
          </div>

          @if (receiptEntries(); as entries) {
            <app-payment-receipt [entries]="entries" />
          }

          @if (actionFailure(); as failure) {
            <div data-testid="payment-action-error">
              <app-alert [tone]="failure.kind === 'retryable-provider' ? 'info' : 'error'">
                <span>{{ failure.message }}</span>
              </app-alert>

              @if (failure.salesOrder; as order) {
                <!-- Shown because the order survived: the buyer needs to see that the
                     retry is against something that already exists. -->
                <p class="mt-2 text-sm text-slate-600" data-testid="payment-preserved-order">
                  <ng-container i18n="@@payment.preservedOrder">Your order</ng-container>:
                  {{ order }}
                </p>
              }
            </div>
          }

          @if (dismissed()) {
            <div data-testid="payment-dismissed">
              <app-alert tone="info">
                <span i18n="@@payment.dismissed"
                  >The payment window was closed. Your order is saved - you can try paying
                  again.</span
                >
              </app-alert>
            </div>
          }

          <!-- The server decides, twice: is_payable gates the whole block, and the
               method list is whatever it published. A failed signature or a refused
               second attempt additionally withdraws the controls locally, so the page
               cannot invite an attempt that is guaranteed to fail. -->
          @if (canPay()) {
            <app-payment-method-list
              [methods]="data.payment_methods"
              [selected]="selectedMethod()"
              [disabled]="busy()"
              (select)="onSelectMethod($event)"
            />

            <div>
              <button
                yob-button
                type="button"
                class="w-full sm:w-auto"
                [disabled]="selectedMethod() === null"
                [loading]="busy()"
                (click)="onPay()"
                data-testid="payment-pay"
              >
                {{ payLabel() }}
              </button>

              @if (busyLabel(); as label) {
                <p
                  class="mt-3 text-sm text-slate-600"
                  aria-live="polite"
                  data-testid="payment-busy"
                >
                  {{ label }}
                </p>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class PaymentPage {
  /** Bound from `/payment/:token` by `withComponentInputBinding`. */
  readonly token = input.required<string>();

  private readonly api = inject(PaymentApi);
  private readonly razorpay = inject(RazorpayCheckout);

  /**
   * What is owed, how it may be paid, and where it stands.
   *
   * Keyed on the token so it reloads if the route ever changes, and reloaded by hand
   * after anything that can have moved the obligation: a refused method means the
   * eligible set moved on, and a completed payment means the state did.
   */
  protected readonly checkout = rxResource({
    params: () => ({ token: this.token() }),
    stream: ({ params }) => this.api.getCheckoutData(params.token),
  });

  protected readonly selectedMethod = signal<PaymentMethodDto | null>(null);
  protected readonly dismissed = signal(false);
  protected readonly notice = signal<ActionNotice | null>(null);

  private readonly processing = signal(false);
  private readonly awaitingProvider = signal(false);
  private readonly verifying = signal(false);
  private readonly actionFailureSignal = signal<PaymentFailure | null>(null);

  protected readonly actionFailure = this.actionFailureSignal.asReadonly();

  /**
   * The spinner is for the FIRST load only.
   *
   * A reload after a payment keeps the previous value on screen, so swapping the whole
   * page for a spinner would make a settled payment flicker back to "loading" at the
   * exact moment the buyer is looking for confirmation.
   */
  protected readonly showSpinner = computed(
    () => this.checkout.isLoading() && this.checkout.value() === undefined,
  );

  /**
   * No further payment attempt is possible against this obligation.
   *
   * An already-settled payment, a revoked link or a failed signature are all finished
   * states rather than transient faults - the payment controls are withdrawn so the
   * page cannot invite an attempt that is guaranteed to fail.
   */
  protected readonly isTerminal = computed(() => this.actionFailureSignal()?.kind === 'terminal');

  /**
   * Whether to offer a payment action at all.
   *
   * The server's `is_payable` is the authority; the local terminal check only ever
   * *removes* the controls after a failure this page has seen for itself. A client may
   * narrow what the server allows, never widen it.
   */
  protected readonly canPay = computed(() => {
    const data = this.checkout.value();

    if (data === undefined || this.isTerminal()) {
      return false;
    }

    return data.state.is_payable;
  });

  /**
   * Present only once something has been collected.
   *
   * The server omits `receipt` entirely before that, which is why this returns null
   * rather than an empty array - there is nothing to head a "Payments received"
   * section with.
   */
  protected readonly receiptEntries = computed(() => {
    const entries = this.checkout.value()?.receipt;
    return entries !== undefined && entries.length > 0 ? entries : null;
  });

  /**
   * "Try again" after an attempt that did not complete, "Pay now" otherwise.
   *
   * Taken from the server's own state as well as from what happened locally: a buyer
   * returning to a link whose last attempt failed should be offered a retry, not a
   * button implying nothing has been tried.
   */
  protected readonly payLabel = computed(() => {
    const status = this.checkout.value()?.state.collection_status;
    const retrying =
      this.dismissed() ||
      this.actionFailureSignal() !== null ||
      status === 'Failed' ||
      status === 'Processing';

    return retrying
      ? $localize`:@@payment.tryAgain:Try again`
      : $localize`:@@payment.pay:Pay now`;
  });

  protected readonly noticeMessage = computed(() =>
    this.notice() === 'payment-received'
      ? $localize`:@@payment.notice.received:Payment received. Thank you.`
      : // Deliberately not "payment successful": Pay Later moves no money, and telling
        // a buyer otherwise would say their invoice is settled when it is not.
        $localize`:@@payment.notice.placed:Your order has been placed. Payment is still outstanding.`,
  );

  /**
   * One guard for every asynchronous step.
   *
   * It blocks a second `process_payment`, a second Razorpay open, and a second
   * `verify_payment` alike. They are different operations but the same hazard: each
   * duplicate is a real financial action, and the buyer has no way to tell that the
   * first is still running.
   */
  protected readonly busy = computed(
    () => this.processing() || this.awaitingProvider() || this.verifying(),
  );

  protected readonly busyLabel = computed(() => {
    if (this.verifying()) {
      return $localize`:@@payment.busy.verifying:Confirming your payment…`;
    }
    if (this.awaitingProvider()) {
      return $localize`:@@payment.busy.provider:Waiting for the payment window…`;
    }
    if (this.processing()) {
      return $localize`:@@payment.busy.processing:Preparing your payment…`;
    }
    return null;
  });

  /** A failure that stopped the page loading at all. */
  protected readonly loadFailure = computed<PaymentFailure | null>(() => {
    const error = this.checkout.error();
    return error === undefined || error === null
      ? null
      : paymentFailure(normalizeYobFailure(error));
  });

  protected onSelectMethod(method: PaymentMethodDto): void {
    if (this.busy()) {
      return;
    }
    this.selectedMethod.set(method);
    // A new choice supersedes whatever the last one failed with.
    this.actionFailureSignal.set(null);
    this.dismissed.set(false);
  }

  /**
   * Start the chosen method against **this** obligation.
   *
   * Sends only the token and the method's **name** - so a retry after a failed or
   * abandoned attempt reuses the same Payment Request, the same Sales Order and the
   * same provider order. Nothing is shown as paid here: Pay Later reports an unpaid
   * order, and Razorpay only hands off to the provider.
   */
  protected onPay(): void {
    const method = this.selectedMethod();
    if (method === null || this.busy()) {
      return;
    }

    this.processing.set(true);
    this.actionFailureSignal.set(null);
    this.dismissed.set(false);
    this.notice.set(null);

    this.api.processPayment(this.token(), method).subscribe({
      next: (result) => {
        this.processing.set(false);
        this.onProcessed(result);
      },
      error: (failure: unknown) => {
        this.processing.set(false);
        this.onProcessFailed(failure);
      },
    });
  }

  private onProcessed(result: ProcessPaymentDto): void {
    if (isRazorpayOrder(result)) {
      void this.openProvider(result);
      return;
    }

    // Offline method: an order exists and nothing has been paid. The server's own view
    // of that - Awaiting Payment, still payable - is what the page then renders, rather
    // than a locally composed screen that a refresh would contradict.
    this.notice.set('order-placed');
    this.selectedMethod.set(null);
    this.checkout.reload();
  }

  private onProcessFailed(failure: unknown): void {
    const error = normalizeYobFailure(failure);
    const mapped = paymentFailure(error);
    this.actionFailureSignal.set(mapped);

    if (mapped.kind === 'method-refused') {
      // The server just told us the eligible set is not what we rendered. Re-read it
      // and drop the rejected choice rather than leaving it selected and clickable.
      this.selectedMethod.set(null);
      this.checkout.reload();
    }
  }

  /**
   * Hand off to Razorpay Checkout.
   *
   * Every option comes from the server's reply. `amount` in particular is in **provider
   * units** (paise) and is passed through untouched - converting it here would be a
   * hundredfold error in one direction or the other.
   */
  private async openProvider(order: RazorpayOrderDto): Promise<void> {
    if (this.awaitingProvider()) {
      return;
    }

    this.awaitingProvider.set(true);

    try {
      await this.razorpay.open(
        {
          key: order.razorpay_key,
          amount: order.amount,
          currency: order.currency,
          order_id: order.order_id,
          name: this.businessName() ?? undefined,
          // The CANONICAL reference, so an invoice payment describes itself as the
          // invoice it is. The deprecated `sales_order` alias would print an invoice
          // name under an order's label.
          description: order.reference_name,
          prefill: this.prefill(),
        },
        {
          onSuccess: (response) => this.onProviderSuccess(response),
          onDismiss: () => this.onProviderDismissed(),
        },
      );
    } catch (failure: unknown) {
      this.awaitingProvider.set(false);

      if (failure instanceof RazorpayUnavailableError) {
        this.actionFailureSignal.set({
          kind: 'generic',
          message: razorpayUnavailableMessage(),
          salesOrder: order.reference_name,
        });
        return;
      }

      this.actionFailureSignal.set(paymentFailure(normalizeYobFailure(failure)));
    }
  }

  /**
   * The buyer closed the modal.
   *
   * Not a failure, and emphatically not a rollback: `process_payment` already committed
   * the Sales Order before the modal opened. The obligation is re-read so the page
   * shows where the server now thinks it stands, and the retry pays the same request.
   */
  private onProviderDismissed(): void {
    this.awaitingProvider.set(false);
    this.dismissed.set(true);
    this.checkout.reload();
  }

  /**
   * Razorpay says it succeeded; the server decides whether it did.
   *
   * Nothing is presented as paid until `verify_payment` returns. The callback's word is
   * not evidence - the server independently fetches and validates the provider records.
   * Once it has, the obligation is re-read and the authoritative receipt is what the
   * buyer sees.
   */
  private onProviderSuccess(response: RazorpayHandlerResponse): void {
    this.awaitingProvider.set(false);

    if (this.verifying()) {
      return;
    }

    this.verifying.set(true);

    this.api.verifyPayment(response).subscribe({
      next: () => {
        this.verifying.set(false);
        this.notice.set('payment-received');
        this.selectedMethod.set(null);
        this.checkout.reload();
      },
      error: (failure: unknown) => {
        this.verifying.set(false);
        this.actionFailureSignal.set(paymentFailure(normalizeYobFailure(failure)));
      },
    });
  }

  /** The trading name, for the provider modal's header. */
  private businessName(): string | null {
    const data = this.checkout.value();
    if (data === undefined) {
      return null;
    }
    return isCartBacked(data) ? data.cart.company : (data.company ?? null);
  }

  /**
   * Buyer details for the modal, only where the contract actually supplies them.
   *
   * Cart-backed responses carry a resolved contact with an email and phone. The
   * document projections carry no contact details at all - the committed-cart one has
   * only a record *name*, which is not an email address, and the clean Phase 34
   * projections publish none - so nothing is prefilled there rather than guessing.
   */
  private prefill(): { name?: string; email?: string; contact?: string } | undefined {
    const data: PaymentCheckoutDto | undefined = this.checkout.value();
    if (data === undefined || !isCartBacked(data) || data.contact === null) {
      return undefined;
    }

    const { full_name, email, phone } = data.contact;
    const prefill = {
      ...(full_name !== null ? { name: full_name } : {}),
      ...(email !== null ? { email } : {}),
      ...(phone !== null ? { contact: phone } : {}),
    };

    return Object.keys(prefill).length > 0 ? prefill : undefined;
  }
}
