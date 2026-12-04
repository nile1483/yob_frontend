import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';

/**
 * The Phase 34 payment contract, as the storefront consumes it (mirrors at API 3.19.0).
 *
 * A pure read of the mirrors and of Angular's own source from disk; nothing here mounts
 * a page. What it defends is the handful of claims the feature rests on, each of which
 * would otherwise fail silently:
 *
 * 1. the mirrors are at **3.19.0** and byte-identical to one another;
 * 2. `money`, `state` and the canonical reference pair are published as the handoff
 *    describes them;
 * 3. **`sales_order` is not used as a source discriminator anywhere in Angular.** It is
 *    deprecated, it carries an invoice name on an invoice-origin request, and a client
 *    that branched on it would mislabel a payment. A grep is the only thing that can
 *    hold that line - a runtime test would pass against a mock that never exercised an
 *    invoice.
 */

interface Schema {
  readonly type?: string;
  readonly description?: string;
  readonly nullable?: boolean;
  readonly enum?: readonly string[];
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly items?: Schema;
  readonly $ref?: string;
  readonly default?: unknown;
}

interface Operation {
  readonly description?: string;
  readonly summary?: string;
  readonly security?: readonly unknown[];
  readonly requestBody?: {
    readonly required?: boolean;
    readonly content?: Record<string, { readonly schema?: Schema }>;
  };
  readonly parameters?: readonly { readonly name: string; readonly required?: boolean }[];
  readonly responses?: Record<string, unknown>;
  readonly 'x-deprecated-response-fields'?: Record<
    string,
    { readonly status?: string; readonly replaced_by?: readonly string[]; readonly since?: string }
  >;
}

interface OpenApiDocument {
  readonly info: { readonly version: string };
  readonly paths: Record<string, Record<string, Operation>>;
  readonly components: { readonly schemas: Record<string, Schema> };
}

function contract(file: string): OpenApiDocument {
  return JSON.parse(readFileSync(resolve(process.cwd(), file), 'utf8')) as OpenApiDocument;
}

function source(file: string): string {
  return readFileSync(resolve(process.cwd(), file), 'utf8');
}

/** Source with comments removed, so prose about a field cannot pass for a use of it. */
function executable(file: string): string {
  return source(file)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const REFERENCE = contract('reference/api/openapi.json');
const HANDOFF = contract('docs/api-handoff/openapi.json');

const PAYMENT_SOURCES = [
  'src/app/domains/payment/pages/payment-page.ts',
  'src/app/domains/payment/parts/payment-summary.ts',
  'src/app/domains/payment/parts/payment-money.ts',
  'src/app/domains/payment/parts/payment-status.ts',
  'src/app/domains/payment/parts/payment-receipt.ts',
  'src/app/domains/payment/payment-state.ts',
  'src/app/domains/orders/parts/pending-payments.ts',
  'src/app/domains/orders/pages/orders-page.ts',
];

function operation(method: string, verb: 'get' | 'post'): Operation {
  const path = REFERENCE.paths[`/api/method/${method}`];
  expect(path, `${method} is published`).toBeDefined();
  const op = path![verb];
  expect(op, `${method} publishes a ${verb}`).toBeDefined();
  return op!;
}

test.describe('payment contract (Phase 34)', () => {
  test('the mirrors are 3.19.0 and identical', () => {
    expect(REFERENCE.info.version).toBe('3.19.0');
    expect(HANDOFF.info.version).toBe(REFERENCE.info.version);
    expect(JSON.stringify(HANDOFF)).toBe(JSON.stringify(REFERENCE));
  });

  test('PaymentMoney publishes the five figures, and payable_now is the payable one', () => {
    const money = REFERENCE.components.schemas['PaymentMoney']!;
    const fields = Object.keys(money.properties ?? {}).sort();

    expect(fields).toEqual([
      'collected_amount',
      'currency',
      'payable_now',
      'remaining_amount',
      'requested_amount',
    ]);
    // All five are required, so none may be treated as optional by the client.
    expect([...(money.required ?? [])].sort()).toEqual(fields);

    // The contract's own words, and the rule the pay button obeys.
    expect(money.properties?.['payable_now']?.description ?? '').toContain('ONLY amount');
  });

  test('the Angular DTO spells PaymentMoney exactly', () => {
    const published = Object.keys(
      REFERENCE.components.schemas['PaymentMoney']!.properties ?? {},
    ).sort();

    const types = source('src/app/domains/payment/contracts/payment.types.ts');
    const declared = /export interface PaymentMoneyDto \{([\s\S]*?)\n\}/.exec(types)?.[1] ?? '';
    const fields = [...declared.matchAll(/readonly (\w+)[?]?:/g)].map((m) => m[1]!).sort();

    expect(fields).toEqual(published);
  });

  test('the Angular union is exactly the published collection-status enum', () => {
    const published = [
      ...(REFERENCE.components.schemas['PaymentState']!.properties?.['collection_status']?.enum ??
        []),
    ].sort();

    expect(published).toHaveLength(8);
    expect(published).toContain('Awaiting Payment');

    const types = source('src/app/domains/payment/contracts/payment.types.ts');
    const declared = /export type PaymentCollectionStatus =([\s\S]*?);/.exec(types)?.[1] ?? '';
    const values = [...declared.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();

    expect(values).toEqual(published);
  });

  test('every published status is rendered, not defaulted away', () => {
    // The label table must name all eight. A page cannot prove this: an expired link is
    // refused at the resolver, so that state never reaches the payment page at all.
    const statuses =
      REFERENCE.components.schemas['PaymentState']!.properties?.['collection_status']?.enum ?? [];
    const state = source('src/app/domains/payment/payment-state.ts');

    for (const status of statuses) {
      expect(state, `no wording for ${status}`).toContain(`case '${status}':`);
    }
  });

  test('is_payable is what gates a payment action', () => {
    const state = REFERENCE.components.schemas['PaymentState']!;
    expect(state.properties?.['is_payable']?.description ?? '').toContain('no payment action');

    // And the page reads it rather than inferring intent from an empty method array.
    const page = executable('src/app/domains/payment/pages/payment-page.ts');
    expect(page).toContain('state.is_payable');
  });

  test('the receipt publishes a truncated provider reference and nothing secret', () => {
    const receipt = REFERENCE.components.schemas['PaymentReceiptEntry']!;
    expect(receipt.description ?? '').toContain('TRUNCATED');

    const fields = Object.keys(receipt.properties ?? {});
    for (const absent of ['signature', 'razorpay_signature', 'provider_log', 'raw']) {
      expect(fields, `receipt published ${absent}`).not.toContain(absent);
    }
    expect(receipt.properties?.['source']?.enum).toEqual(['Razorpay', 'Manual']);
  });

  test('both payment responses publish the canonical reference pair', () => {
    for (const method of [
      'yob_storefront.api.payment.process_payment',
      'yob_storefront.api.payment.verify_payment',
    ]) {
      const op = operation(method, 'post');
      const description = op.description ?? '';

      expect(description, `${method} documents the canonical pair`).toContain(
        'reference_doctype',
      );
      expect(description).toContain('reference_name');
      // The contract says so in its own words, and this is the sentence the frontend
      // is built on.
      expect(description).toContain('Never use `sales_order` to determine the source type');
    }
  });

  test('sales_order is formally deprecated on both responses', () => {
    for (const method of [
      'yob_storefront.api.payment.process_payment',
      'yob_storefront.api.payment.verify_payment',
    ]) {
      const deprecated = operation(method, 'post')['x-deprecated-response-fields'];
      expect(deprecated, `${method} marks the alias`).toBeDefined();
      expect(deprecated!['sales_order']?.status).toBe('deprecated');
      expect(deprecated!['sales_order']?.replaced_by).toEqual([
        'reference_doctype',
        'reference_name',
      ]);
      expect(deprecated!['sales_order']?.since).toBe('3.15.0');
    }
  });

  test('Angular never branches on sales_order', () => {
    // THE guard. Reading the alias at all is suspicious; comparing it to a doctype or
    // feeding it to a conditional is the actual defect, and on an invoice-origin
    // request it would be wrong rather than merely untidy.
    for (const file of PAYMENT_SOURCES) {
      const code = executable(file);

      expect(code, `${file} reads the deprecated alias`).not.toMatch(/\.sales_order\b/);
      expect(code, `${file} branches on the deprecated alias`).not.toMatch(
        /sales_order\s*===|===\s*['"]Sales Order['"]\s*\?/,
      );
    }
  });

  test('the canonical fields are what the page actually uses', () => {
    const page = executable('src/app/domains/payment/pages/payment-page.ts');
    // The provider modal is described from the canonical reference, so an invoice
    // payment names the invoice.
    expect(page).toContain('order.reference_name');

    const pending = executable('src/app/domains/orders/parts/pending-payments.ts');
    expect(pending).toContain('entry.reference_doctype');
    expect(pending).toContain('entry.reference_name');
  });

  test('source_kind is published, and is not used to pick the payload shape', () => {
    const checkout = operation('yob_storefront.api.payment.get_checkout_data', 'get');
    expect(checkout.description ?? '').toContain('source_kind');

    // A committed cart answers source_kind 'cart' with a Sales Order payload, so the
    // union must narrow on source_doctype. Guarding the narrowing helpers is enough:
    // they are the only place the literals are compared.
    const types = executable('src/app/domains/payment/contracts/payment.types.ts');
    expect(types).toContain("data.source_doctype === 'Cart'");
    expect(types).not.toMatch(/source_kind\s*===\s*'cart'/);
  });

  test('pending payments takes no input and returns no credential', () => {
    const op = operation('yob_storefront.api.order.get_pending_payments', 'get');

    // No parameters at all: the customer comes from the session and is the only
    // filter, so there is nothing a client could send to widen the result.
    expect(op.parameters ?? []).toEqual([]);
    expect(op.description ?? '').toContain('No bearer token is returned');

    const entry = REFERENCE.components.schemas['PendingPaymentEntry']!;
    const fields = Object.keys(entry.properties ?? {});
    for (const absent of ['token', 'payment_url', 'checkout_token']) {
      expect(fields, `the list published ${absent}`).not.toContain(absent);
    }
  });

  test('the Angular DTO spells PendingPaymentEntry exactly', () => {
    const published = Object.keys(
      REFERENCE.components.schemas['PendingPaymentEntry']!.properties ?? {},
    ).sort();

    const types = source('src/app/domains/orders/contracts/orders.types.ts');
    const declared =
      /export interface PendingPaymentEntryDto \{([\s\S]*?)\n\}/.exec(types)?.[1] ?? '';
    const fields = [...declared.matchAll(/readonly (\w+)[?]?:/g)].map((m) => m[1]!).sort();

    expect(fields).toEqual(published);
  });

  test('Pay Now is a POST that takes only the payment request', () => {
    const op = operation('yob_storefront.api.order.get_payment_link', 'post');
    const schema = op.requestBody?.content?.['application/json']?.schema;

    expect(op.requestBody?.required).toBe(true);
    expect(Object.keys(schema?.properties ?? {})).toEqual(['payment_request']);
    expect(schema?.required).toEqual(['payment_request']);
    // No customer, no order, no invoice: nothing that could name another tenant's row.
    for (const absent of ['customer', 'sales_order', 'reference_name']) {
      expect(Object.keys(schema?.properties ?? {})).not.toContain(absent);
    }
  });

  test('Pay Now resolves an existing obligation and returns a relative path', () => {
    const op = operation('yob_storefront.api.order.get_payment_link', 'post');
    const data = REFERENCE.components.schemas['PaymentLinkResponse']?.properties?.['message']
      ?.properties?.['data'];

    expect(data?.description ?? '').toContain('Never creates another Payment Request');
    expect(data?.properties?.['payment_url']?.description ?? '').toContain('Relative path');
    // Identical answer for a missing request and another customer's.
    expect(op.description ?? '').toContain('Answers `order_not_found` identically');

    // And the client routes to the published path rather than composing one.
    const page = executable('src/app/domains/orders/pages/orders-page.ts');
    expect(page).toContain('link.payment_url');
    expect(page).not.toMatch(/['"`]\/payment\//);
  });

  test('the invoice projection publishes a display name, not a Customer docname', () => {
    // The clean Phase 34 surface. A page that reached for a docname here would break
    // against the real server, and the handoff asks the SPA to move to customer_name.
    const checkout = operation('yob_storefront.api.payment.get_checkout_data', 'get');
    expect(checkout.description ?? '').toContain('sales_invoice');

    const summary = executable('src/app/domains/payment/parts/payment-summary.ts');
    expect(summary).toContain('data.customer_name');
    // The legacy docname is never read as a fallback.
    expect(summary).not.toMatch(/data\.customer\b(?!_name)/);
  });
});
