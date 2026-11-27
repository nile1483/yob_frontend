import { isRecord } from '../../app/foundation/network/yob-api.types';
import type { MockContext, MockHandler } from '../core/mock-handler';
import { type MockReply, mockPermissionError, mockSuccess, mockYobError } from '../core/mock-reply';
import { MOCK_ORDER_DETAILS, MOCK_ORDER_LIST } from '../fixtures/orders.fixture';
import { MOCK_PAYMENT_LINK, MOCK_PENDING_PAYMENTS } from '../fixtures/payment.fixture';

/**
 * Buyer order handlers.
 *
 * Reproduces `yob_storefront/api/order.py`, including the parts a convenient mock
 * would smooth over: the list takes **no parameters at all** - no pagination, no
 * filters, no sorting - and carries no currency or payment fields, so a page cannot
 * quietly grow a dependency on data the real endpoint does not send.
 *
 * Both endpoints are authenticated; a guest gets the raw Frappe 403, as everywhere.
 */

const getOrders: MockHandler = (ctx) => {
  const guard = requireSession(ctx);
  if (guard) {
    return guard;
  }

  const orders = ctx.scenario === 'empty' ? [] : MOCK_ORDER_LIST;

  return mockSuccess(orders, {
    notice: 'Orders fetched successfully',
    meta: { count: orders.length },
  });
};

/**
 * One order.
 *
 * The backend checks ownership *before* loading, so an unknown order and another
 * customer's answer identically with `order_not_found`. The mock does the same: it
 * knows nothing about other customers, and every id outside its own fixtures - real or
 * invented - produces the same 404. That is what makes the identifier un-probeable.
 */
const getOrderDetails: MockHandler = (ctx) => {
  const guard = requireSession(ctx);
  if (guard) {
    return guard;
  }

  const orderId = ctx.params.get('order_id') ?? '';

  if (orderId === '') {
    return mockYobError('validation_failed', 'Order ID is required.', {
      field: 'order_id',
      status: 422,
    });
  }

  const order = MOCK_ORDER_DETAILS[orderId];
  if (order === undefined) {
    return mockYobError('order_not_found', 'Order not found.', {
      field: 'order_id',
      status: 404,
    });
  }

  return mockSuccess(order, { notice: 'Order fetched successfully' });
};

/**
 * The signed-in customer's unpaid obligations (API 3.15.0).
 *
 * **Takes no parameters**, and the mock refuses to grow any: the customer comes from
 * the session and is the only filter. A mock that accepted a customer or payment
 * request here would let a page learn to send one, which is the disclosure this
 * endpoint is shaped to prevent.
 *
 * Carries no checkout token, exactly as published.
 */
const getPendingPayments: MockHandler = (ctx) => {
  const guard = requireSession(ctx);
  if (guard) {
    return guard;
  }

  if (ctx.scenario === 'pending-payments-unavailable') {
    return mockYobError('internal_error', 'Pending payments are unavailable.', { status: 500 });
  }

  const pending = ctx.scenario === 'empty' ? [] : MOCK_PENDING_PAYMENTS;

  return mockSuccess(pending, {
    notice: 'Pending payments fetched successfully',
    meta: { count: pending.length },
  });
};

/**
 * Pay Now: the path to an EXISTING obligation.
 *
 * Creates nothing. The mock returns the one token it honours, so the page navigates to
 * the same payment page a cart checkout would reach - which is the behaviour that
 * matters: one obligation, reopened, not a second one created.
 *
 * An unknown Payment Request answers `order_not_found`, the same code the backend uses
 * for another customer's request. The mock knows nothing about other customers and
 * cannot distinguish them, which is precisely why the two must look identical.
 */
const getPaymentLink: MockHandler = (ctx) => {
  const guard = requireSession(ctx);
  if (guard) {
    return guard;
  }

  const body = ctx.request.body;
  const paymentRequest =
    isRecord(body) && typeof body['payment_request'] === 'string' ? body['payment_request'] : '';

  if (paymentRequest === '') {
    return mockYobError('validation_failed', 'Payment request is required.', {
      field: 'payment_request',
      status: 422,
    });
  }

  if (ctx.scenario === 'pending-payment-link-unavailable') {
    return mockYobError('order_not_found', 'Payment request not found.', { status: 404 });
  }

  const known = MOCK_PENDING_PAYMENTS.some((entry) => entry.payment_request === paymentRequest);

  if (!known) {
    return mockYobError('order_not_found', 'Payment request not found.', { status: 404 });
  }

  return mockSuccess(
    { ...MOCK_PAYMENT_LINK, payment_request: paymentRequest },
    { notice: 'Payment link issued' },
  );
};

function requireSession(ctx: MockContext): MockReply | null {
  return ctx.session.isAuthenticated() ? null : mockPermissionError(ctx.rpcMethod);
}

export const ORDERS_HANDLERS: Readonly<Record<string, MockHandler>> = {
  'yob_storefront.api.order.get_orders': getOrders,
  'yob_storefront.api.order.get_order_details': getOrderDetails,
  'yob_storefront.api.order.get_pending_payments': getPendingPayments,
  'yob_storefront.api.order.get_payment_link': getPaymentLink,
};
