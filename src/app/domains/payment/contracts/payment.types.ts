/**
 * Public payment contracts. API **3.15.0**.
 *
 * Reference 2.0.0 (`payment.*`), verification level **`test`** - the real endpoints
 * executed in-process against seeded data inside a rolled-back savepoint with a
 * deterministic Razorpay fake. Real envelopes from the real implementation, but no HTTP
 * round trip and no live provider. Nothing here is inferred beyond those captures.
 *
 * ## The one idea that shapes this whole file
 *
 * A Payment Request is backed by a **Cart** before payment is initiated and by a
 * **Sales Order** afterwards, and `/payment/:token` keeps working across that
 * transition. So the same URL, reloaded, can return a different shape than it did a
 * minute ago - and that is normal operation, not an error.
 *
 * The shapes are therefore a discriminated union on `source_doctype`, not one
 * flattened "payment-ish" object. Flattening would mean inventing a Cart for orders
 * that no longer have one, and the document shapes genuinely differ: `items[]` is
 * flat, and `billing_address`/`shipping_address` are **name strings** rather than
 * objects.
 *
 * ## `source_doctype` and `source_kind` answer different questions (Phase 34)
 *
 * 3.14.0 added `source_kind`, and it is tempting to treat it as the discriminator. It
 * is not.
 *
 * - **`source_doctype`** says what **payload** arrived - `Cart`, `Sales Order` or
 *   `Sales Invoice`. It is what narrows this union.
 * - **`source_kind`** says where the obligation **came from** - a storefront cart, a
 *   merchant-raised order, or a merchant-raised invoice. It is what decides whether
 *   Pay Later can ever be on offer and how the page should talk about the document.
 *
 * They disagree in a case that happens on every single storefront payment: once
 * `process_payment` commits, a cart-origin obligation answers `source_kind: 'cart'`
 * with a **Sales Order payload**. Switching the union on `source_kind` would therefore
 * look for a `cart` object that is not there. Verified in the backend's own dispatcher
 * (`api/payment.get_checkout_data`), which branches on `kind == cart && !committed_at`.
 *
 * ## Why so much of the document projection is optional
 *
 * Four projections share these two document shapes, not two:
 *
 * 1. the **strict** backend Sales Order view - display names only, no docnames;
 * 2. the **committed-cart** Sales Order view - the same fields *plus* the legacy
 *    `customer` / address / `contact_person` docnames the deployed SPA reads;
 * 3. the Sales Invoice view - `posting_date`, `due_date` and the separately labelled
 *    `invoice_accounting_outstanding`, and no order status;
 * 4. the **status-only** view, reached when a closed obligation's source can no longer
 *    be read: `source_name`, `amount`, `currency`, `items: []` and nothing else.
 *
 * Marking the document fields required would make this file claim things the fourth
 * projection does not send. They are optional because the server genuinely omits them,
 * and the page renders what arrived rather than what it hoped for.
 */

/** A payment method the server considers eligible for this obligation. */
export interface PaymentMethodDto {
  /**
   * The Payment Method record name, e.g. `"Razorpay"`, `"Pay Later"`.
   *
   * **This is what `process_payment` takes.** Not `method_code`. See
   * `PaymentApi.processPayment`.
   */
  readonly name: string;
  /**
   * A stable machine code, e.g. `"razorpay"`, `"paylater"`.
   *
   * Used only to decide which browser integration runs *after* `process_payment`
   * replies. Never sent.
   */
  readonly method_code: string;
  /** `"Online"` / `"Offline"`. Descriptive; eligibility is never derived from it. */
  readonly payment_type: string;
  /** Server-chosen ordering. The list is rendered in this order. */
  readonly display_order: number;
  readonly icon: string | null;
  readonly description: string | null;
}

/** A resolved address block, as the Cart-backed shape returns it. */
export interface PaymentAddressDto {
  readonly name: string;
  /** Backend-rendered **HTML**, and it can embed a GSTIN. Never bound as markup. */
  readonly display: string | null;
  readonly city: string | null;
  readonly state: string | null;
  readonly country: string | null;
  readonly pincode: string | null;
}

/** The resolved contact block, Cart-backed shape only. */
export interface PaymentContactDto {
  readonly name: string;
  readonly full_name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
}

/** One cart line inside the Cart-backed shape. */
export interface PaymentCartLineDto {
  readonly item_code: string;
  /** Verified as `null` in the capture - the cart child row does not carry it. */
  readonly item_name: string | null;
  readonly quantity: number;
  readonly rate: number;
  readonly amount: number;
  readonly uom: string | null;
  readonly total_amount: number;
  readonly tax_amount: number;
  readonly discount_amount: number;
  readonly pricing_rule_label: string | null;
}

/** The cart document inside the Cart-backed shape. */
export interface PaymentCartDto {
  readonly name: string;
  readonly customer: string;
  readonly company: string;
  readonly currency: string;
  readonly status: string;
  readonly total_quantity: number;
  readonly net_total: number;
  readonly tax_total: number;
  readonly grand_total: number;
  readonly total_discount: number;
  readonly items: readonly PaymentCartLineDto[];
}

/** One order line inside the Sales-Order-backed shape. Flat, and shorter than a cart line. */
export interface PaymentOrderLineDto {
  readonly item_code: string;
  /** Present here, unlike the cart line - the order row carries the resolved name. */
  readonly item_name: string | null;
  readonly quantity: number;
  readonly rate: number;
  readonly amount: number;
  readonly uom: string | null;
}

/**
 * Where the obligation came from. **Provenance, not payload** - see the file header.
 *
 * Decides how the page talks about the document, and is the only thing that explains
 * why Pay Later can appear at all: the server offers it for `cart` and never for the
 * two merchant-raised kinds.
 */
export type PaymentSourceKind = 'cart' | 'sales_order' | 'sales_invoice';

/**
 * The YOB **collection** status. Not an accounting status, and not `docstatus`.
 *
 * The full published enum, in the contract's own order. All eight are reachable and
 * all eight are rendered; see `payment-state.ts`.
 */
export type PaymentCollectionStatus =
  | 'Unpaid'
  | 'Partially Paid'
  | 'Paid'
  | 'Processing'
  | 'Awaiting Payment'
  | 'Expired'
  | 'Failed'
  | 'Cancelled';

/**
 * What is owed, as YOB collection amounts.
 *
 * Every number here is the server's. The page displays them and never derives one from
 * another - not even `remaining = requested - collected`, which happens to hold today:
 * `payable_now` is additionally clamped by the reference document's own ceiling, so
 * arithmetic that looked equivalent would start disagreeing the moment an invoice is
 * part-settled outside YOB.
 */
export interface PaymentMoneyDto {
  readonly currency: string;
  /** The immutable Payment Request amount. */
  readonly requested_amount: number;
  /** Sum of active YOB collection records. */
  readonly collected_amount: number;
  /** `requested - collected`, never negative. */
  readonly remaining_amount: number;
  /**
   * **The only amount a payment may be started for**, and the only one that may be
   * shown next to a pay button. `min(remaining, reference payable ceiling)`, and `0`
   * when nothing may be paid.
   */
  readonly payable_now: number;
}

/** The obligation's collection state, and whether a payment may be started at all. */
export interface PaymentStateDto {
  readonly collection_status: PaymentCollectionStatus;
  /**
   * False means render a status page and offer no payment action.
   *
   * The server already forces `payment_methods` to `[]` when this is false, so a
   * method loop degrades on its own - but this flag is the stated rule, and the page
   * checks it rather than inferring intent from an empty array.
   */
  readonly is_payable: boolean;
}

/** Whether a collected payment came through the provider or was recorded by hand. */
export type PaymentReceiptSource = 'Razorpay' | 'Manual';

/**
 * One collected payment, as a token holder may see it.
 *
 * `reference` is **already truncated** by the server (`pay_…vFDc`). Signatures and raw
 * provider payloads are never published, and nothing here is reassembled into a full
 * provider reference.
 */
export interface PaymentReceiptEntryDto {
  readonly amount: number;
  readonly currency: string;
  readonly paid_on: string | null;
  readonly source: PaymentReceiptSource;
  readonly method: string | null;
  readonly reference: string | null;
}

/** Fields every shape shares. Everything authoritative about the money lives here. */
interface PaymentCheckoutCommon {
  /**
   * The amount owed, in **normal business units** (135.0 = INR 135.00).
   *
   * From the immutable Payment Request, never recomputed from the lines. Note this is
   * *not* the same scale as the Razorpay `amount` in `process_payment`'s reply, which
   * is in provider units.
   */
  readonly amount: number;
  readonly currency: string;
  readonly payment_request: string;
  readonly source_name: string;
  /** Server-eligible methods only. Rendered exactly as given; never filtered here. */
  readonly payment_methods: readonly PaymentMethodDto[];
  /** Provenance. See the file header for why this does **not** narrow the union. */
  readonly source_kind: PaymentSourceKind;
  /** Unconditional since 3.14.0 - the backend decorates every projection with it. */
  readonly money: PaymentMoneyDto;
  /** Unconditional since 3.14.0. */
  readonly state: PaymentStateDto;
  /**
   * Present once anything has been collected, absent before that.
   *
   * So its absence means "nothing collected yet", never "no receipt available" - which
   * is why it is optional rather than an empty array.
   */
  readonly receipt?: readonly PaymentReceiptEntryDto[];
}

/** Before payment is initiated: the obligation still points at the cart. */
export interface CartBackedCheckoutDto extends PaymentCheckoutCommon {
  readonly source_doctype: 'Cart';
  readonly cart: PaymentCartDto;
  readonly contact: PaymentContactDto | null;
  readonly billing_address: PaymentAddressDto | null;
  readonly shipping_address: PaymentAddressDto | null;
  readonly cart_updated: boolean;
  readonly removed_items: readonly string[];
  readonly price_updated_items: readonly string[];
}

/**
 * After `process_payment` committed the order.
 *
 * Note what is *not* here: no `cart`, no `contact` object, and the addresses are bare
 * record names. The cart is no longer payment truth, so the server stops reporting it -
 * and the page must render what it is actually given rather than fetching extra data to
 * make the two views look alike.
 */
export interface SalesOrderBackedCheckoutDto extends PaymentCheckoutCommon {
  readonly source_doctype: 'Sales Order';
  /**
   * The customer's **display name**, added in Phase 34 beside the legacy docname.
   *
   * This is the field to render. Optional only because the status-only projection
   * omits it.
   */
  readonly customer_name?: string;
  /**
   * **DEPRECATED** - the Customer docname. Published only on the committed-cart
   * projection, for the deployed SPA; the strict backend projection omits it. Prefer
   * {@link customer_name}.
   */
  readonly customer?: string;
  readonly company?: string;
  readonly items: readonly PaymentOrderLineDto[];
  readonly transaction_date?: string | null;
  readonly net_total?: number;
  readonly tax_total?: number;
  /** The order's own total. Not what is being collected - that is `money`. */
  readonly document_total?: number;
  /** A record **name string**, not an object. Committed-cart projection only. */
  readonly billing_address?: string | null;
  readonly shipping_address?: string | null;
  readonly contact_person?: string | null;
  readonly order_status?: string;
  /** Frappe submit state: 0 draft, 1 submitted, 2 cancelled. */
  readonly docstatus?: number;
}

/**
 * A merchant-raised Sales Invoice obligation (Phase 34).
 *
 * Published clean from the start: a display `customer_name` and no docnames anywhere.
 *
 * The field that needs care is {@link invoice_accounting_outstanding}. It is ERPNext's
 * accounting figure on the invoice and is **not** what this link collects - the link
 * collects `money.payable_now`. The two are different numbers measuring different
 * things, and the contract asks explicitly that the UI never let them read as one.
 */
export interface SalesInvoiceBackedCheckoutDto extends PaymentCheckoutCommon {
  readonly source_doctype: 'Sales Invoice';
  readonly customer_name?: string;
  readonly company?: string;
  readonly items: readonly PaymentOrderLineDto[];
  readonly posting_date?: string | null;
  readonly due_date?: string | null;
  readonly net_total?: number;
  readonly tax_total?: number;
  readonly document_total?: number;
  /**
   * ERPNext's accounting outstanding **on the invoice**. Label it as such or omit it.
   *
   * YOB records collections without posting accounting entries, so this figure can
   * legitimately disagree with `money.collected_amount` - an invoice may read fully
   * outstanding while YOB says paid. Both are correct about different systems.
   */
  readonly invoice_accounting_outstanding?: number;
  readonly docstatus?: number;
}

/** What `get_checkout_data` returns. Branch on `source_doctype`. */
export type PaymentCheckoutDto =
  | CartBackedCheckoutDto
  | SalesOrderBackedCheckoutDto
  | SalesInvoiceBackedCheckoutDto;

/** Either projection built from a submitted document rather than a live cart. */
export type DocumentBackedCheckoutDto =
  | SalesOrderBackedCheckoutDto
  | SalesInvoiceBackedCheckoutDto;

/** Narrowing helper, so pages never compare the literal in more than one place. */
export function isCartBacked(data: PaymentCheckoutDto): data is CartBackedCheckoutDto {
  return data.source_doctype === 'Cart';
}

/** Narrows to the invoice projection, the only one carrying accounting outstanding. */
export function isSalesInvoiceBacked(
  data: PaymentCheckoutDto,
): data is SalesInvoiceBackedCheckoutDto {
  return data.source_doctype === 'Sales Invoice';
}

/** Narrows to either document projection - flat `items[]`, no cart object. */
export function isDocumentBacked(data: PaymentCheckoutDto): data is DocumentBackedCheckoutDto {
  return !isCartBacked(data);
}

/**
 * `process_payment`'s reply for an offline method such as Pay Later.
 *
 * `amount` is the **normal business amount** here - unlike the Razorpay reply. And
 * `payment_status` is `"Unpaid"`: an order exists, no money has moved.
 */
export interface PayLaterResultDto {
  readonly payment_method: string;
  /**
   * A genuine Sales Order name here, and **not** the deprecated alias case.
   *
   * The offline branch carries no `reference_doctype`/`reference_name` because it is
   * only ever reached from a cart: the server withholds Pay Later from both
   * merchant-raised kinds, so there is no invoice-origin offline payment for the pair
   * to disambiguate. Typed as it is sent rather than padded with fields the backend
   * does not publish.
   */
  readonly sales_order: string;
  readonly payment_request: string;
  readonly amount: number;
  readonly currency: string;
  readonly payment_status: string;
}

/**
 * `process_payment`'s reply for Razorpay.
 *
 * `amount` is in **provider units** - paise, so `13500` means INR 135.00. It is handed
 * to the Razorpay widget untouched. Multiplying or dividing it here would be a
 * hundred-fold payment error in whichever direction.
 *
 * `razorpay_key` is the publishable key. There is no secret, and the browser must never
 * expect one.
 */
export interface RazorpayOrderDto {
  readonly payment_method: string;
  readonly razorpay_key: string;
  readonly order_id: string;
  readonly amount: number;
  readonly currency: string;
  /** **CANONICAL.** Which kind of document is being paid. */
  readonly reference_doctype: PaidReferenceDoctype;
  /** **CANONICAL.** Its name. */
  readonly reference_name: string;
  /**
   * **DEPRECATED since 3.15.0** - use {@link reference_doctype} +
   * {@link reference_name}.
   *
   * It carries the same *name*, which for an invoice-origin request means an **invoice
   * name under a field called `sales_order`**. It is not a discriminator and nothing
   * may branch on it. See {@link PaidReference}.
   */
  readonly sales_order: string;
  readonly payment_request: string;
}

/**
 * Which document a payment settled against.
 *
 * `'Cart'` is deliberately absent: by the time a payment is initiated the obligation
 * always references a real document, and the backend's own enum lists these two only.
 */
export type PaidReferenceDoctype = 'Sales Order' | 'Sales Invoice';

/**
 * The three ways the payment responses name the paid document.
 *
 * Read the first two. The third exists because the previously deployed storefront read
 * it, and it is actively misleading: on an invoice payment `sales_order` holds an
 * invoice name. The contract marks it `x-deprecated-response-fields` as of 3.15.0.
 *
 * One asymmetry worth knowing, because it rules out ever "falling back" to the alias:
 * on a **replayed** settlement the alias keeps its per-branch value and is `null` for
 * a non-Sales-Order reference, while the canonical pair is always populated.
 */
export interface PaidReference {
  readonly reference_doctype: PaidReferenceDoctype;
  readonly reference_name: string;
  /** @deprecated Carries the reference *name* whatever its type. Never branch on it. */
  readonly sales_order: string | null;
}

/** Either outcome of `process_payment`. Discriminated by `payment_method`'s code. */
export type ProcessPaymentDto = PayLaterResultDto | RazorpayOrderDto;

/** True when the reply carries the provider handoff rather than an offline result. */
export function isRazorpayOrder(data: ProcessPaymentDto): data is RazorpayOrderDto {
  return typeof (data as RazorpayOrderDto).order_id === 'string';
}

/** What `verify_payment` returns once the server has validated the signature. */
export interface VerifyPaymentDto {
  /** **CANONICAL.** Populated on a first settlement and on a replayed one alike. */
  readonly reference_doctype: PaidReferenceDoctype;
  /** **CANONICAL.** */
  readonly reference_name: string;
  /**
   * **DEPRECATED since 3.15.0.** `null` on a replayed settlement whose reference is
   * not a Sales Order - see {@link PaidReference}.
   */
  readonly sales_order: string | null;
  readonly payment_request: string;
  readonly payment_id: string;
}

/** The three fields Razorpay hands back, and the entire body `verify_payment` takes. */
export interface RazorpayVerificationRequest {
  readonly razorpay_order_id: string;
  readonly razorpay_payment_id: string;
  readonly razorpay_signature: string;
}
