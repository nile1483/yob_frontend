import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';

import {
  isCartBacked,
  isSalesInvoiceBacked,
  type PaymentCheckoutDto,
} from '../contracts/payment.types';

/** One line, reduced to what every source shape can actually supply. */
interface SummaryLine {
  readonly key: string;
  readonly label: string;
  readonly quantity: number;
  readonly uom: string | null;
  readonly rate: number;
  readonly amount: number;
}

/**
 * What is being paid for.
 *
 * Renders **any** source shape: a cart document with rich lines, a flat Sales Order, a
 * Sales Invoice with its own posting and due dates, or the status-only projection that
 * carries a reference and nothing else. The differences are handled here, once, rather
 * than by pretending a submitted invoice still has a cart.
 *
 * ## It no longer states the amount
 *
 * Before Phase 34 this section ended in "Amount due", taken from `data.amount`. It
 * does not any more, and that is the point: `money` is now the authority on what is
 * owed and what may be paid, and two differently-derived "amount" figures on one
 * payment screen is precisely the confusion the contract asks the UI to avoid. This
 * section answers *what for*; `app-payment-money` answers *how much*.
 *
 * Document totals still appear, because a payer comparing the page against their own
 * copy of the order needs them - but they are labelled as the document's totals and sit
 * apart from the money block.
 *
 * ## No arithmetic
 *
 * Per-line figures and totals are the server's. Nothing is summed to invent a subtotal
 * the server did not state.
 *
 * ## The one thing this component must not do
 *
 * An invoice publishes `invoice_accounting_outstanding` - ERPNext's accounting figure -
 * and YOB publishes what it has collected. They measure different systems and can
 * legitimately disagree. They are therefore rendered in different places, with
 * different words, and the accounting one carries a sentence saying what it is. Showing
 * them as two unlabelled numbers is the single failure mode the contract names.
 */
@Component({
  selector: 'app-payment-summary',
  imports: [CurrencyPipe, DatePipe],
  template: `
    <section
      class="rounded-lg border border-slate-200 bg-slate-50/60 p-4"
      aria-labelledby="payment-summary-heading"
      data-testid="payment-summary"
      [attr.data-source-kind]="data().source_kind"
      [attr.data-source-doctype]="data().source_doctype"
    >
      <!-- No i18n attribute: the heading is already a localized string chosen in TS,
           and marking an interpolation for translation would extract the braces. -->
      <h2 id="payment-summary-heading" class="text-base font-semibold text-slate-900">
        {{ heading() }}
      </h2>

      <p class="mt-1 text-sm text-slate-600">
        <span data-testid="payment-source-reference">{{ reference() }}</span>
      </p>

      @if (customerName(); as name) {
        <p class="mt-1 text-sm text-slate-600" data-testid="payment-customer-name">{{ name }}</p>
      }

      <dl class="mt-2 flex flex-col gap-1 text-sm text-slate-600">
        @if (documentDate(); as date) {
          <div class="flex gap-2">
            <dt>{{ dateLabel() }}</dt>
            <dd data-testid="payment-document-date">{{ date | date: 'mediumDate' }}</dd>
          </div>
        }

        @if (dueDate(); as due) {
          <div class="flex gap-2">
            <dt i18n="@@payment.summary.dueDate">Due</dt>
            <dd data-testid="payment-due-date">{{ due | date: 'mediumDate' }}</dd>
          </div>
        }

        @if (orderStatus(); as status) {
          <div class="flex gap-2">
            <!-- The DOCUMENT's own status, which is not the collection status. The
                 badge above the summary carries that one. -->
            <dt i18n="@@payment.summary.orderStatus">Order status</dt>
            <dd data-testid="payment-order-status">{{ status }}</dd>
          </div>
        }
      </dl>

      @if (lines().length > 0) {
        <ul class="mt-3 flex flex-col gap-3">
          @for (line of lines(); track line.key) {
            <li class="flex justify-between gap-4 text-sm" data-testid="payment-line">
              <span class="min-w-0">
                <span class="block font-medium break-words">{{ line.label }}</span>
                <span class="block text-slate-600">
                  {{ line.quantity }} {{ line.uom }} × {{ line.rate | currency: data().currency }}
                </span>
              </span>
              <span class="shrink-0 font-medium">{{ line.amount | currency: data().currency }}</span>
            </li>
          }
        </ul>
      }

      <dl class="mt-4 flex flex-col gap-2 border-t border-slate-200 pt-3 text-sm">
        @if (cartTotals(); as totals) {
          @if (totals.total_discount !== 0) {
            <div class="flex justify-between gap-4 text-green-900">
              <dt i18n="@@payment.summary.discount">Discount</dt>
              <dd>{{ totals.total_discount | currency: data().currency }}</dd>
            </div>
          }
          @if (totals.tax_total !== 0) {
            <div class="flex justify-between gap-4">
              <dt i18n="@@payment.summary.tax">Tax</dt>
              <dd data-testid="payment-tax">{{ totals.tax_total | currency: data().currency }}</dd>
            </div>
          }
        } @else {
          @if (documentTax(); as tax) {
            <div class="flex justify-between gap-4">
              <dt i18n="@@payment.summary.tax">Tax</dt>
              <dd data-testid="payment-tax">{{ tax | currency: data().currency }}</dd>
            </div>
          }
          @if (documentTotal(); as total) {
            <div class="flex justify-between gap-4">
              <dt>{{ totalLabel() }}</dt>
              <dd class="font-medium tabular-nums" data-testid="payment-document-total">
                {{ total | currency: data().currency }}
              </dd>
            </div>
          }
        }
      </dl>

      @if (accountingOutstanding(); as outstanding) {
        <!-- ACCOUNTING, and said so. This is the invoice's own outstanding in ERPNext,
             not what this link collects - YOB records collections without posting any
             accounting entry, so the two can disagree and both be right. -->
        <div
          class="mt-4 rounded-md border border-slate-200 bg-white p-3 text-sm"
          data-testid="payment-invoice-accounting"
        >
          <dl class="flex justify-between gap-4">
            <dt class="text-slate-600" i18n="@@payment.summary.accountingOutstanding">
              Invoice outstanding in our accounts
            </dt>
            <dd class="font-medium tabular-nums" data-testid="payment-accounting-outstanding">
              {{ outstanding | currency: data().currency }}
            </dd>
          </dl>
          <p class="mt-1 text-slate-600" i18n="@@payment.summary.accountingNote">
            This is the invoice balance in our accounting records. It is kept separately
            from the payments received against this link, so the two figures can differ.
          </p>
        </div>
      }

      @if (billing() || shipping() || contact()) {
        <div class="mt-4 flex flex-col gap-1 border-t border-slate-200 pt-4 text-sm text-slate-600">
          @if (billing(); as address) {
            <p data-testid="payment-billing">
              <ng-container i18n="@@payment.summary.billing">Billing</ng-container>: {{ address }}
            </p>
          }
          @if (shipping(); as address) {
            <p data-testid="payment-shipping">
              <ng-container i18n="@@payment.summary.shipping">Shipping</ng-container>: {{ address }}
            </p>
          }
          @if (contact(); as person) {
            <p data-testid="payment-contact">
              <ng-container i18n="@@payment.summary.contact">Contact</ng-container>: {{ person }}
            </p>
          }
        </div>
      }
    </section>
  `,
})
export class PaymentSummary {
  readonly data = input.required<PaymentCheckoutDto>();

  /** Named after the document, so a payer knows what they are looking at. */
  protected readonly heading = computed(() => {
    const data = this.data();

    if (isSalesInvoiceBacked(data)) {
      return $localize`:@@payment.summary.invoiceHeading:Invoice summary`;
    }

    return $localize`:@@payment.summary.orderHeading:Order summary`;
  });

  /** The order, invoice or cart this payment is for, shown so the buyer can quote it. */
  protected readonly reference = computed(() => this.data().source_name);

  /**
   * The display name, never the docname.
   *
   * `customer_name` is the Phase 34 field and the only one the clean backend
   * projections publish. The legacy `customer` docname is deliberately not used as a
   * fallback: it is a database identifier, it is the exposure §6 of the handoff asks
   * the SPA to stop depending on, and the committed-cart projection that still carries
   * it also carries `customer_name` beside it.
   */
  protected readonly customerName = computed(() => {
    const data = this.data();
    return isCartBacked(data) ? null : (data.customer_name ?? null);
  });

  protected readonly dateLabel = computed(() =>
    isSalesInvoiceBacked(this.data())
      ? $localize`:@@payment.summary.postingDate:Invoice date`
      : $localize`:@@payment.summary.orderDate:Order date`,
  );

  protected readonly documentDate = computed(() => {
    const data = this.data();

    if (isCartBacked(data)) {
      return null;
    }

    return isSalesInvoiceBacked(data) ? (data.posting_date ?? null) : (data.transaction_date ?? null);
  });

  protected readonly dueDate = computed(() => {
    const data = this.data();
    return isSalesInvoiceBacked(data) ? (data.due_date ?? null) : null;
  });

  /** Only orders have one; carts are uncommitted and invoices do not publish it. */
  protected readonly orderStatus = computed(() => {
    const data = this.data();

    if (isCartBacked(data) || isSalesInvoiceBacked(data)) {
      return null;
    }

    return data.order_status ?? null;
  });

  protected readonly totalLabel = computed(() =>
    isSalesInvoiceBacked(this.data())
      ? $localize`:@@payment.summary.invoiceTotal:Invoice total`
      : $localize`:@@payment.summary.orderTotal:Order total`,
  );

  protected readonly lines = computed<readonly SummaryLine[]>(() => {
    const data = this.data();

    if (isCartBacked(data)) {
      return data.cart.items.map((item, index) => ({
        // Cart rows report `item_name` as null in the verified capture, so the code is
        // the only label available - and it is a real, quotable identifier here.
        key: `${item.item_code}-${index}`,
        label: item.item_name ?? item.item_code,
        quantity: item.quantity,
        uom: item.uom,
        rate: item.rate,
        amount: item.amount,
      }));
    }

    return data.items.map((item, index) => ({
      key: `${item.item_code}-${index}`,
      label: item.item_name ?? item.item_code,
      quantity: item.quantity,
      uom: item.uom,
      rate: item.rate,
      amount: item.amount,
    }));
  });

  /** Cart-backed only: the server states these, so they can be shown. */
  protected readonly cartTotals = computed(() => {
    const data = this.data();
    return isCartBacked(data) ? data.cart : null;
  });

  /** Zero is not shown: a tax row reading nil is noise on a payment screen. */
  protected readonly documentTax = computed(() => {
    const data = this.data();

    if (isCartBacked(data)) {
      return null;
    }

    const tax = data.tax_total;
    return typeof tax === 'number' && tax !== 0 ? tax : null;
  });

  protected readonly documentTotal = computed(() => {
    const data = this.data();
    return isCartBacked(data) ? null : (data.document_total ?? null);
  });

  protected readonly accountingOutstanding = computed(() => {
    const data = this.data();

    if (!isSalesInvoiceBacked(data)) {
      return null;
    }

    return data.invoice_accounting_outstanding ?? null;
  });

  protected readonly billing = computed(() => addressLabel(this.data(), 'billing_address'));
  protected readonly shipping = computed(() => addressLabel(this.data(), 'shipping_address'));

  protected readonly contact = computed(() => {
    const data = this.data();

    if (isCartBacked(data)) {
      // `full_name` only. The contact's record *name* was previously used as a
      // fallback, and it is one of the internal docnames §6 of the handoff asks the
      // SPA to stop depending on - for a decorative line, which is not worth holding
      // a backend cleanup hostage over. With no display name, nothing is shown.
      return data.contact?.full_name ?? null;
    }

    return isSalesInvoiceBacked(data) ? null : (data.contact_person ?? null);
  });
}

/**
 * A displayable address, from whichever form the source shape uses.
 *
 * Cart-backed gives an object; the committed-cart Sales Order view gives a record name
 * string; the clean Phase 34 projections give nothing at all, and nothing is rendered
 * rather than reaching for a docname. The object's `display` field is deliberately
 * unused - it is backend-rendered HTML that embeds a GSTIN.
 */
function addressLabel(
  data: PaymentCheckoutDto,
  field: 'billing_address' | 'shipping_address',
): string | null {
  if (isSalesInvoiceBacked(data)) {
    return null;
  }

  const value = data[field];

  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === 'string') {
    return value;
  }

  const parts = [value.city, value.state, value.pincode, value.country].filter(
    (part): part is string => typeof part === 'string' && part !== '',
  );

  return parts.length > 0 ? parts.join(', ') : value.name;
}
