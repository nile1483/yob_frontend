import type {
  PaymentLinkDto,
  PendingPaymentEntryDto,
} from '../../app/domains/orders/contracts/orders.types';
import type {
  CartBackedCheckoutDto,
  PaymentCheckoutDto,
  PaymentMethodDto,
  PaymentMoneyDto,
  PaymentReceiptEntryDto,
  SalesInvoiceBackedCheckoutDto,
  SalesOrderBackedCheckoutDto,
} from '../../app/domains/payment/contracts/payment.types';

/**
 * A source projection **before** the server decorates it.
 *
 * The real backend builds a projection and then attaches `source_kind`, `money`,
 * `state` and - once anything is collected - `receipt` to it (`api/payment._decorate`).
 * The mock server does the same, so these fixtures are deliberately the undecorated
 * half. Typing them this way still catches a misspelled projection field, which a bare
 * object literal would not.
 */
type MockProjection<T extends PaymentCheckoutDto> = Omit<
  T,
  'source_kind' | 'money' | 'state' | 'receipt' | 'payment_methods'
>;

/**
 * Payment fixtures, shaped from reference 2.0.0 `payment.get_checkout_data`.
 *
 * Fictitious throughout. The Razorpay identifiers match the reference's own obviously
 * fake examples (`order_EXAMPLE0001`), and no real key or signature appears anywhere -
 * `razorpay_key` here is a visibly fake publishable key, and there is no secret,
 * because the browser never receives one.
 */

/** The token the mock issues from `proceed_to_payment`, and the only one it honours. */
export const MOCK_CHECKOUT_TOKEN = 'mock-checkout-token-0001';

export const MOCK_PAYMENT_REQUEST = 'ACC-PRQ-2026-00002';
export const MOCK_SALES_ORDER = 'SAL-ORD-2026-00002';
export const MOCK_CART_NAME = 'CART-2026-08-0002';
export const MOCK_RAZORPAY_ORDER_ID = 'order_EXAMPLE0001';
/** Publishable key only. Obviously fake, and not a secret. */
export const MOCK_RAZORPAY_KEY = 'rzp_test_EXAMPLE0001';

/** Business units, as `get_checkout_data` and Pay Later report it. */
export const MOCK_AMOUNT = 135.0;
/** Provider units for the same money: paise. Razorpay only. */
export const MOCK_AMOUNT_PAISE = 13500;
export const MOCK_CURRENCY = 'INR';

export const MOCK_METHOD_PAY_LATER: PaymentMethodDto = {
  name: 'Pay Later',
  method_code: 'paylater',
  payment_type: 'Offline',
  display_order: 1,
  icon: null,
  description: 'Pay against your agreed credit terms.',
};

export const MOCK_METHOD_RAZORPAY: PaymentMethodDto = {
  name: 'Razorpay',
  method_code: 'razorpay',
  payment_type: 'Online',
  display_order: 2,
  icon: null,
  description: 'Card, UPI or net banking.',
};

/**
 * Before payment is initiated.
 *
 * Note `item_name` is `null` on the cart row - that is what the verified capture shows,
 * and the summary has to cope with it rather than assuming a name is present.
 */
export const MOCK_CART_BACKED: MockProjection<CartBackedCheckoutDto> = {
  source_doctype: 'Cart',
  source_name: MOCK_CART_NAME,
  payment_request: MOCK_PAYMENT_REQUEST,
  amount: MOCK_AMOUNT,
  currency: MOCK_CURRENCY,
  cart: {
    name: MOCK_CART_NAME,
    customer: 'Mock Trading Co',
    company: 'Shayona Technology',
    currency: MOCK_CURRENCY,
    status: 'Draft',
    total_quantity: 12,
    net_total: 135.0,
    tax_total: 0.0,
    grand_total: 135.0,
    total_discount: 15.0,
    items: [
      {
        item_code: 'YOB-BOLT-M10',
        item_name: null,
        quantity: 12.0,
        rate: 11.25,
        amount: 135.0,
        uom: 'Nos',
        total_amount: 135.0,
        tax_amount: 0.0,
        discount_amount: 1.25,
        pricing_rule_label: 'YOB Demo Bulk Discount',
      },
    ],
  },
  contact: {
    name: 'Demo Buyer-Mock Trading Co',
    full_name: 'Priya Mock',
    email: 'priya.mock@example.invalid',
    phone: '+91 22 5550 0101',
  },
  billing_address: {
    name: 'Mock Trading Co-Billing',
    display: 'Plot 19, Sanand Industrial Estate<br>Ahmedabad<br>Gujarat<br>382110<br>India<br>',
    city: 'Ahmedabad',
    state: 'Gujarat',
    country: 'India',
    pincode: '382110',
  },
  shipping_address: {
    name: 'Mock Trading Co-Shipping',
    display: 'Plot 19, Sanand Industrial Estate<br>Ahmedabad<br>Gujarat<br>382110<br>India<br>',
    city: 'Ahmedabad',
    state: 'Gujarat',
    country: 'India',
    pincode: '382110',
  },
  cart_updated: false,
  removed_items: [],
  price_updated_items: [],
};

/**
 * After commitment.
 *
 * Deliberately different, exactly as the contract is: flat `items[]`, addresses as bare
 * **name strings**, no cart, no contact object.
 */
export const MOCK_SALES_ORDER_BACKED: MockProjection<SalesOrderBackedCheckoutDto> = {
  source_doctype: 'Sales Order',
  source_name: MOCK_SALES_ORDER,
  payment_request: MOCK_PAYMENT_REQUEST,
  amount: MOCK_AMOUNT,
  currency: MOCK_CURRENCY,
  customer: 'Mock Trading Co',
  company: 'Shayona Technology',
  items: [
    {
      item_code: 'YOB-BOLT-M10',
      item_name: 'Hex Bolt M10 x 50mm',
      quantity: 12.0,
      rate: 11.25,
      amount: 135.0,
      uom: 'Nos',
    },
  ],
  billing_address: 'Mock Trading Co-Billing',
  shipping_address: 'Mock Trading Co-Shipping',
  contact_person: 'Demo Buyer-Mock Trading Co',
  order_status: 'Draft',
  docstatus: 0,
};

// ---------------------------------------------------------------------------
// Phase 34: collection money, state, receipts, and the two backend projections
// ---------------------------------------------------------------------------

/** A merchant-raised invoice obligation. Clean projection: no docnames anywhere. */
export const MOCK_SALES_INVOICE = 'SINV-2026-00002';
/** A merchant-raised order obligation, separate from the cart-origin one. */
export const MOCK_BACKEND_SALES_ORDER = 'SAL-ORD-2026-00009';

/** Part payment, used by the partially-paid scenario. */
export const MOCK_PART_COLLECTED = 50.0;

/**
 * The money block, composed the way the server composes it.
 *
 * `payable_now` is passed in rather than derived here, because on the real backend it
 * is clamped by the reference document's own ceiling and is not simply the remainder.
 * A mock that computed it would teach the frontend a rule the backend does not follow.
 */
export function mockPaymentMoney(collected: number, payableNow: number): PaymentMoneyDto {
  return {
    currency: MOCK_CURRENCY,
    requested_amount: MOCK_AMOUNT,
    collected_amount: collected,
    remaining_amount: Math.max(MOCK_AMOUNT - collected, 0),
    payable_now: payableNow,
  };
}

/** A settled provider payment, with the reference already truncated as published. */
export const MOCK_RECEIPT_RAZORPAY: PaymentReceiptEntryDto = {
  amount: MOCK_AMOUNT,
  currency: MOCK_CURRENCY,
  paid_on: '2026-11-20 10:31:02',
  source: 'Razorpay',
  method: 'upi',
  reference: 'pay_…E0001',
};

/** A collection the merchant recorded by hand - deliberately worded differently. */
export const MOCK_RECEIPT_MANUAL: PaymentReceiptEntryDto = {
  amount: MOCK_PART_COLLECTED,
  currency: MOCK_CURRENCY,
  paid_on: '2026-11-18',
  source: 'Manual',
  method: 'Bank Transfer',
  reference: 'UTR-00042',
};

/**
 * The **strict** backend Sales Order projection (Phase 34).
 *
 * Note what is absent and must stay absent: `customer`, `billing_address`,
 * `shipping_address` and `contact_person`. This surface has no deployed client and
 * starts clean, so a page that reached for a docname here would break against the real
 * server.
 */
export const MOCK_BACKEND_ORDER_BACKED: MockProjection<SalesOrderBackedCheckoutDto> = {
  source_doctype: 'Sales Order' as const,
  source_name: MOCK_BACKEND_SALES_ORDER,
  payment_request: MOCK_PAYMENT_REQUEST,
  amount: MOCK_AMOUNT,
  currency: MOCK_CURRENCY,
  customer_name: 'Mock Trading Co',
  company: 'Shayona Technology',
  transaction_date: '2026-11-14',
  items: [
    {
      item_code: 'YOB-BOLT-M10',
      item_name: 'Hex Bolt M10 x 50mm',
      quantity: 12.0,
      rate: 11.25,
      amount: 135.0,
      uom: 'Nos',
    },
  ],
  net_total: 135.0,
  tax_total: 0.0,
  document_total: 135.0,
  order_status: 'To Deliver and Bill',
  docstatus: 1,
};

/**
 * The Sales Invoice projection.
 *
 * `invoice_accounting_outstanding` is deliberately **not** equal to the YOB remaining
 * amount: YOB records collections without posting accounting entries, so the two
 * figures legitimately disagree. A fixture that made them match would let a page blur
 * them and still pass.
 */
export const MOCK_INVOICE_BACKED: MockProjection<SalesInvoiceBackedCheckoutDto> = {
  source_doctype: 'Sales Invoice' as const,
  source_name: MOCK_SALES_INVOICE,
  payment_request: MOCK_PAYMENT_REQUEST,
  amount: MOCK_AMOUNT,
  currency: MOCK_CURRENCY,
  customer_name: 'Mock Trading Co',
  company: 'Shayona Technology',
  posting_date: '2026-11-10',
  due_date: '2026-12-10',
  items: [
    {
      item_code: 'YOB-BOLT-M10',
      item_name: 'Hex Bolt M10 x 50mm',
      quantity: 12.0,
      rate: 11.25,
      amount: 135.0,
      uom: 'Nos',
    },
  ],
  net_total: 135.0,
  tax_total: 0.0,
  document_total: 135.0,
  invoice_accounting_outstanding: 135.0,
  docstatus: 1,
};

/**
 * The buyer's pending obligations.
 *
 * Three rows on purpose: a cart-origin order awaiting payment, a part-paid invoice, and
 * a row the server will not start a payment for. **No token appears on any of them** -
 * that is the contract, and a fixture carrying one would let a page read it.
 *
 * The first row's `reference_name` is the mock order list's unpaid order, so the orders
 * page can badge a real row rather than a name nothing matches.
 */
export const MOCK_PENDING_PAYMENTS: readonly PendingPaymentEntryDto[] = [
  {
    payment_request: MOCK_PAYMENT_REQUEST,
    reference_doctype: 'Sales Order',
    reference_name: 'SAL-ORD-MOCK-0002',
    date: '2026-08-10',
    currency: MOCK_CURRENCY,
    requested_amount: 899.0,
    collected_amount: 0,
    remaining_amount: 899.0,
    collection_status: 'Awaiting Payment',
    payable: true,
  },
  {
    payment_request: 'ACC-PRQ-2026-00009',
    reference_doctype: 'Sales Invoice',
    reference_name: MOCK_SALES_INVOICE,
    date: '2026-11-10',
    currency: MOCK_CURRENCY,
    requested_amount: 135.0,
    collected_amount: MOCK_PART_COLLECTED,
    remaining_amount: 85.0,
    collection_status: 'Partially Paid',
    payable: true,
  },
  {
    payment_request: 'ACC-PRQ-2026-00010',
    reference_doctype: 'Sales Order',
    reference_name: 'SAL-ORD-2026-00011',
    date: '2026-11-21',
    currency: MOCK_CURRENCY,
    requested_amount: 400.0,
    collected_amount: 0,
    remaining_amount: 400.0,
    // A live provider attempt: the server refuses a second start while one is in
    // flight, so the row is shown without an action.
    collection_status: 'Processing',
    payable: false,
  },
];

/** What `get_payment_link` answers for the first pending row. */
export const MOCK_PAYMENT_LINK: PaymentLinkDto = {
  payment_request: MOCK_PAYMENT_REQUEST,
  token: MOCK_CHECKOUT_TOKEN,
  // RELATIVE, exactly as the contract publishes it.
  payment_url: `/payment/${MOCK_CHECKOUT_TOKEN}`,
  remaining_amount: 899.0,
  currency: MOCK_CURRENCY,
};
