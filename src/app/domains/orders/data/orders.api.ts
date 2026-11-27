import { Service, inject } from '@angular/core';
import { map, type Observable } from 'rxjs';

import { YobApiClient } from '../../../foundation/network/yob-api-client';
import type {
  OrderDetailDto,
  OrderSummaryDto,
  PaymentLinkDto,
  PendingPaymentEntryDto,
} from '../contracts/orders.types';

const GET_ORDERS = 'yob_storefront.api.order.get_orders';
const GET_ORDER_DETAILS = 'yob_storefront.api.order.get_order_details';
const GET_PENDING_PAYMENTS = 'yob_storefront.api.order.get_pending_payments';
const GET_PAYMENT_LINK = 'yob_storefront.api.order.get_payment_link';

/**
 * The buyer's own orders.
 *
 * Both endpoints are authenticated storefront APIs: the customer is derived from the
 * session, never sent. Nothing here touches Frappe's generic `/api/resource/Sales
 * Order` - the storefront API is the only way in, and it is what enforces ownership.
 */
@Service()
export class OrdersApi {
  private readonly api = inject(YobApiClient);

  /**
   * Every order belonging to the signed-in customer, newest first.
   *
   * **No parameters exist.** No pagination, no filters, no sort options, no search -
   * the endpoint takes nothing and returns the whole list ordered `creation desc`. No
   * such controls are offered in the UI, because offering them would mean inventing
   * behaviour the API cannot honour.
   *
   * The rows carry no currency and no payment information; see `orders.types.ts`.
   */
  getOrders(): Observable<readonly OrderSummaryDto[]> {
    return this.api.get<readonly OrderSummaryDto[]>(GET_ORDERS).pipe(map((r) => r.data));
  }

  /**
   * One order in full.
   *
   * `orderId` is the Sales Order **`name`** (`SAL-ORD-2026-00001`), which is also what
   * the buyer sees - there is no separate display order number to translate between.
   *
   * ## Ownership is the backend's, and it refuses to leak
   *
   * The endpoint checks `exists("Sales Order", {name, customer})` before loading
   * anything, so an order that does not exist and one belonging to another customer
   * answer **identically**: `404 order_not_found`. Changing the id in the URL
   * therefore reveals nothing, and the frontend must not undo that by wording the two
   * cases differently - it cannot tell them apart anyway.
   *
   * A missing `order_id` answers `422 validation_failed` with `field: "order_id"`.
   */
  getOrderDetails(orderId: string): Observable<OrderDetailDto> {
    return this.api
      .get<OrderDetailDto>(GET_ORDER_DETAILS, { order_id: orderId })
      .pipe(map((r) => r.data));
  }

  /**
   * Everything the signed-in customer still owes money on (API 3.15.0).
   *
   * **No parameters exist**, and that is the security design rather than an omission:
   * the Customer comes from the trusted auth context and is the only filter the server
   * applies. There is no customer, order or payment-request argument to pass, so no
   * URL or query value can widen the result to somebody else's obligations.
   *
   * Carries **no checkout token** - see `PendingPaymentEntryDto`. Obtaining a path is
   * a separate, explicit call.
   */
  getPendingPayments(): Observable<readonly PendingPaymentEntryDto[]> {
    return this.api
      .get<readonly PendingPaymentEntryDto[]>(GET_PENDING_PAYMENTS)
      .pipe(map((r) => r.data));
  }

  /**
   * Pay Now: reopen an obligation the caller's own Customer owns.
   *
   * ## It resolves, it does not create
   *
   * The server returns the path to the **existing** Payment Request - never a second
   * one, and never a second Sales Order - and rotates an expired credential on that
   * same obligation. So this is how a Pay Later order from last week becomes payable
   * again, and why the frontend must not "helpfully" start a fresh checkout instead.
   *
   * ## A POST, because it can change state
   *
   * Credential rotation is a write, so this is a mutating call and carries the CSRF
   * token like any other. A GET would be cacheable and would hand a bearer credential
   * to anything between here and the server.
   *
   * ## Ownership is the backend's, and it refuses to leak
   *
   * `404 order_not_found` is returned **identically** for an unknown Payment Request
   * and for one belonging to another Customer. The frontend cannot tell them apart and
   * must not word them differently.
   *
   * Failures: 404 `order_not_found`, 409 `payment_already_processed` (nothing left to
   * pay).
   */
  getPaymentLink(paymentRequest: string): Observable<PaymentLinkDto> {
    return this.api
      .post<PaymentLinkDto>(GET_PAYMENT_LINK, { payment_request: paymentRequest })
      .pipe(map((r) => r.data));
  }
}
