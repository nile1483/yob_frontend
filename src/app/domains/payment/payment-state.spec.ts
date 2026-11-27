import type { PaymentCollectionStatus } from './contracts/payment.types';
import {
  collectionStatusGuidance,
  collectionStatusLabel,
  collectionStatusTone,
  isReceiptMode,
} from './payment-state';

/**
 * The collection-status vocabulary (API 3.15.0).
 *
 * Two things are pinned here that a page test cannot reach. First, **all eight**
 * published values, including `Expired` - which `get_checkout_data` never renders,
 * because an expired credential is refused at the resolver, but which Pending Payments
 * can list. Second, that none of the wording claims accounting has happened, which is
 * the one promise this whole feature makes about itself.
 */

/** The published enum, copied from `PaymentState.collection_status`. */
const PUBLISHED: readonly PaymentCollectionStatus[] = [
  'Unpaid',
  'Partially Paid',
  'Paid',
  'Processing',
  'Awaiting Payment',
  'Expired',
  'Failed',
  'Cancelled',
];

describe('collection status', () => {
  it('has distinct buyer-facing wording for every published value', () => {
    const labels = PUBLISHED.map(collectionStatusLabel);

    for (const label of labels) {
      expect(label.length).toBeGreaterThan(0);
    }
    // Distinct, because two states that read identically are worse than an untranslated
    // one - a buyer cannot tell a cancelled request from an expired link.
    expect(new Set(labels).size).toBe(PUBLISHED.length);
  });

  it('never renders the backend vocabulary raw', () => {
    // These are internal words. `Unpaid` in particular reads as an accusation and says
    // nothing about what to do next.
    expect(collectionStatusLabel('Unpaid')).not.toBe('Unpaid');
    expect(collectionStatusLabel('Partially Paid')).not.toBe('Partially Paid');
    expect(collectionStatusLabel('Failed')).not.toBe('Failed');
  });

  it('implies no accounting anywhere in the vocabulary', () => {
    // Phase 34 records collections and posts NO accounting entry - no Payment Entry, no
    // Journal Entry, nothing in the ledger. Wording that suggested otherwise would tell
    // a buyer their invoice is settled in our books when it is not.
    const prose = [
      ...PUBLISHED.map(collectionStatusLabel),
      ...PUBLISHED.map((status) => collectionStatusGuidance(status) ?? ''),
    ]
      .join(' ')
      .toLowerCase();

    for (const forbidden of [
      'posted',
      'journal',
      'payment entry',
      'ledger',
      'accounts',
      'invoice cleared',
      'reconciled',
    ]) {
      expect(prose, `wording implies accounting: ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('colours only the states that genuinely finished or stopped', () => {
    expect(collectionStatusTone('Paid')).toBe('success');
    expect(collectionStatusTone('Cancelled')).toBe('danger');
    expect(collectionStatusTone('Expired')).toBe('danger');
    // In flight stays quiet rather than tinting five states five colours.
    expect(collectionStatusTone('Unpaid')).toBe('neutral');
  });

  it('never pairs a stopped state with a reassuring colour', () => {
    for (const status of ['Cancelled', 'Expired', 'Failed'] as const) {
      expect(collectionStatusTone(status)).not.toBe('success');
    }
  });

  it('degrades safely on a value the contract does not publish', () => {
    // Unreachable against 3.15.0. If the server ever adds a ninth value, a neutral
    // word is safer than echoing an internal one at a payer.
    expect(collectionStatusLabel('Something New')).not.toContain('Something New');
    expect(collectionStatusTone('Something New')).toBe('neutral');
    expect(collectionStatusGuidance('Something New')).toBeNull();
  });

  it('explains the states whose word alone leaves a payer unsure', () => {
    for (const status of [
      'Processing',
      'Awaiting Payment',
      'Failed',
      'Cancelled',
      'Expired',
      'Partially Paid',
    ] as const) {
      expect(collectionStatusGuidance(status)).not.toBeNull();
    }

    // `Unpaid` gets none: the page already shows an amount and a pay button, which says
    // it better than a sentence would.
    expect(collectionStatusGuidance('Unpaid')).toBeNull();
  });

  it('points an expired link at the account area rather than at a dead end', () => {
    // The obligation is usually still payable - Pay Now rotates the credential on the
    // same Payment Request.
    expect(collectionStatusGuidance('Expired')).toContain('Pending payments');
  });
});

describe('receipt mode', () => {
  it('needs money collected AND a closed obligation', () => {
    expect(isReceiptMode(135, false)).toBe(true);
    // Part paid but still payable: a receipt and a pay action, not a receipt instead
    // of one.
    expect(isReceiptMode(50, true)).toBe(false);
    // Closed with nothing collected - a cancelled request has no receipt to show.
    expect(isReceiptMode(0, false)).toBe(false);
  });
});
