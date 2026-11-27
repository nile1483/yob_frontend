import { Service, signal } from '@angular/core';

import type {
  PaymentCheckoutDto,
  PaymentCollectionStatus,
  PaymentMethodDto,
  PaymentReceiptEntryDto,
  PaymentSourceKind,
} from '../../app/domains/payment/contracts/payment.types';
import {
  MOCK_AMOUNT,
  MOCK_BACKEND_ORDER_BACKED,
  MOCK_CART_BACKED,
  MOCK_INVOICE_BACKED,
  MOCK_METHOD_PAY_LATER,
  MOCK_METHOD_RAZORPAY,
  MOCK_PART_COLLECTED,
  MOCK_RECEIPT_MANUAL,
  MOCK_RECEIPT_RAZORPAY,
  MOCK_SALES_ORDER_BACKED,
  mockPaymentMoney,
} from '../fixtures/payment.fixture';

/** Which obligation the payment page is rendering. */
export type MockPaymentSource = 'cart' | 'sales_order' | 'sales_invoice';

/**
 * The mock API's payment-obligation state.
 *
 * Models the things the frontend must survive, and no more:
 *
 * 1. **the source moves from Cart to Sales Order when payment is initiated, and the
 *    token keeps working** - the original reason this class exists;
 * 2. the three source projections a public link can carry (Phase 34);
 * 3. the collection state, because `state.is_payable` now decides whether the page is
 *    a payment screen or a status screen, and money collected decides whether there is
 *    a receipt.
 *
 * Everything else about the backend's obligation lifecycle - fingerprints,
 * supersession, credential rotation, the provider claim - is deliberately absent,
 * because the frontend must never depend on it and a mock that simulated it would
 * invite exactly that.
 *
 * ## Decoration happens here, as it does on the server
 *
 * The fixtures are undecorated projections; `source_kind`, `money`, `state` and
 * `receipt` are attached in `checkoutData()`, mirroring `api/payment._decorate`. That
 * keeps one truth about which keys are unconditional: the first three always, `receipt`
 * only once something has been collected.
 *
 * Nothing is persisted; a reload restores the starting state, as with every other mock
 * server here.
 */
@Service()
export class MockServerPayment {
  /** Flips to `true` once `process_payment` commits, exactly as the backend does. */
  private readonly committed = signal(false);

  /** Which projection the token resolves to. */
  private readonly source = signal<MockPaymentSource>('cart');

  /** Money recorded against the obligation, in business units. */
  private readonly collected = signal(0);

  /**
   * A state the mock cannot reach by ordinary means.
   *
   * `Paid` and `Partially Paid` are *derived* from collected money below, because that
   * is how the backend decides them and a frontend must not be taught otherwise. This
   * override exists for the states money cannot produce - `Cancelled`, `Failed`,
   * `Processing`, `Expired` - and for nothing else.
   */
  private readonly statusOverride = signal<PaymentCollectionStatus | null>(null);

  /** Which methods the server currently considers eligible. */
  private readonly eligible = signal<readonly PaymentMethodDto[]>([
    MOCK_METHOD_PAY_LATER,
    MOCK_METHOD_RAZORPAY,
  ]);

  isCommitted(): boolean {
    return this.committed();
  }

  /** Called by `process_payment`; the commitment is idempotent, as the contract says. */
  commit(): void {
    this.committed.set(true);
  }

  eligibleMethods(): readonly PaymentMethodDto[] {
    return this.eligible();
  }

  setEligibleMethods(methods: readonly PaymentMethodDto[]): void {
    this.eligible.set(methods);
  }

  setSource(source: MockPaymentSource): void {
    this.source.set(source);
    // A merchant-raised obligation never had a cart phase, so it is committed from the
    // start - and the server withholds Pay Later from both backend kinds.
    if (source !== 'cart') {
      this.committed.set(true);
      this.eligible.set([MOCK_METHOD_RAZORPAY]);
    }
  }

  setStatus(status: PaymentCollectionStatus): void {
    this.statusOverride.set(status);
  }

  /** A part payment recorded by the merchant: collected money, balance still payable. */
  collectPart(): void {
    this.collected.set(MOCK_PART_COLLECTED);
  }

  /**
   * Settle in full, as `verify_payment` does.
   *
   * The status is left to be derived rather than set: collected == requested *is* Paid,
   * and asserting it separately would let the two disagree.
   */
  settle(): void {
    this.collected.set(MOCK_AMOUNT);
    this.statusOverride.set(null);
  }

  /**
   * The checkout payload for the current lifecycle position, decorated.
   *
   * Before commitment the Cart-backed shape, afterwards the Sales-Order-backed one -
   * with the eligible method list applied to whichever shape is returned, and emptied
   * when payment is not allowed, exactly as the server does.
   */
  checkoutData(): PaymentCheckoutDto {
    const status = this.collectionStatus();
    const payable = this.isPayable(status);
    const collected = this.collected();
    const remaining = Math.max(MOCK_AMOUNT - collected, 0);

    const decoration = {
      source_kind: this.sourceKind(),
      money: mockPaymentMoney(collected, payable ? remaining : 0),
      state: { collection_status: status, is_payable: payable },
      payment_methods: payable ? this.eligible() : [],
      ...(collected > 0 ? { receipt: this.receipt() } : {}),
    };

    if (this.source() === 'sales_invoice') {
      return { ...MOCK_INVOICE_BACKED, ...decoration };
    }

    if (this.source() === 'sales_order') {
      return { ...MOCK_BACKEND_ORDER_BACKED, ...decoration };
    }

    return this.committed()
      ? { ...MOCK_SALES_ORDER_BACKED, ...decoration }
      : { ...MOCK_CART_BACKED, ...decoration };
  }

  /**
   * Provenance, which is not the payload shape.
   *
   * A committed cart obligation stays `cart` while its payload becomes the Sales Order
   * one - the asymmetry the frontend has to get right, so the mock reproduces it
   * rather than smoothing it over.
   */
  private sourceKind(): PaymentSourceKind {
    const source = this.source();
    return source === 'cart' ? 'cart' : source;
  }

  private collectionStatus(): PaymentCollectionStatus {
    const override = this.statusOverride();
    if (override !== null) {
      return override;
    }

    const collected = this.collected();
    if (collected >= MOCK_AMOUNT) {
      return 'Paid';
    }
    if (collected > 0) {
      return 'Partially Paid';
    }

    // Pay Later: committed from a cart, nothing collected, link still usable.
    return this.source() === 'cart' && this.committed() ? 'Awaiting Payment' : 'Unpaid';
  }

  private isPayable(status: PaymentCollectionStatus): boolean {
    if (status === 'Paid' || status === 'Cancelled' || status === 'Expired') {
      return false;
    }

    return Math.max(MOCK_AMOUNT - this.collected(), 0) > 0;
  }

  /** Manual first, then the provider payment: the order money arrived in. */
  private receipt(): readonly PaymentReceiptEntryDto[] {
    return this.collected() >= MOCK_AMOUNT
      ? [MOCK_RECEIPT_RAZORPAY]
      : [MOCK_RECEIPT_MANUAL];
  }

  reset(): void {
    this.committed.set(false);
    this.source.set('cart');
    this.collected.set(0);
    this.statusOverride.set(null);
    this.eligible.set([MOCK_METHOD_PAY_LATER, MOCK_METHOD_RAZORPAY]);
  }
}
