import { expect, test } from '@playwright/test';

import { signInAsMockBuyer, signInWithMockFlags } from './support/auth';
import { expectNoHorizontalOverflow, expectShellUsable } from './support/layout';

/**
 * Pending Payments and Pay Now, in a real browser at every configured viewport
 * (API 3.15.0, Phase 34).
 *
 * The journey these tests stand for is the one that was impossible before this phase:
 * a buyer who closed the payment tab, or chose Pay Later, finding the obligation again
 * and paying it - **the same obligation**, not a second order for the same money.
 *
 * Mock-backed and deterministic, never dependent on the development bench.
 */

const TOKEN = 'mock-checkout-token-0001';
const UNPAID_ORDER = 'SAL-ORD-MOCK-0002';
const INVOICE = 'SINV-2026-00002';

test.describe('finding what is owed', () => {
  test('the orders page lists pending payments above the history', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/orders' });

    await expect(page.getByTestId('pending-payments')).toBeVisible();
    await expect(page.getByTestId('pending-payment-row')).toHaveCount(3);
    // A section on the orders page, not a separate account experience.
    await expect(page.getByTestId('orders-list')).toBeVisible();
    await expectShellUsable(page);
    await expectNoHorizontalOverflow(page);
  });

  test('each row names the document, its kind and what is left to pay', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/orders' });

    const rows = page.getByTestId('pending-payment-row');
    await expect(rows.first()).toContainText(UNPAID_ORDER);
    await expect(rows.nth(1)).toContainText(INVOICE);
    await expect(rows.nth(1)).toHaveAttribute('data-reference-doctype', 'Sales Invoice');
    await expect(page.getByTestId('pending-payment-kind').nth(1)).toContainText('Invoice');
    // The remaining balance, not the full requested amount.
    await expect(page.getByTestId('pending-payment-remaining').nth(1)).toContainText('85');
  });

  test('the list carries no checkout token', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/orders' });
    await expect(page.getByTestId('pending-payments')).toBeVisible();

    const html = await page.content();
    expect(html).not.toContain(TOKEN);
  });

  test('a row the server will not take a payment for has no action', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/orders' });

    await expect(page.getByTestId('pending-payment-row')).toHaveCount(3);
    await expect(page.getByTestId('pending-payment-pay-now')).toHaveCount(2);
    await expect(page.getByTestId('pending-payment-status').nth(2)).toContainText('in progress');
  });

  test('the unpaid order row is badged in the history', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/orders' });

    const row = page.getByTestId('order-row').filter({ hasText: UNPAID_ORDER });
    await expect(row.getByTestId('order-row-pending-payment')).toBeVisible();
    // Only the order that actually owes: an invoice obligation matches no order row.
    await expect(page.getByTestId('order-row-pending-payment')).toHaveCount(1);
  });

  test('no accounting wording appears anywhere', async ({ page }) => {
    // Collection tracking posts no accounting entry, so nothing may imply it has.
    await signInAsMockBuyer(page, { goTo: '/orders' });
    await expect(page.getByTestId('pending-payments')).toBeVisible();

    const body = await page.locator('body').innerText();
    for (const forbidden of ['Posted to Accounts', 'Journal Entry', 'Payment Entry']) {
      expect(body).not.toContain(forbidden);
    }
  });
});

test.describe('Pay Now', () => {
  test('reopens the same obligation rather than starting a new checkout', async ({ page }) => {
    await signInAsMockBuyer(page, { goTo: '/orders' });

    await page.getByTestId('pending-payment-pay-now').first().click();

    // The path the SERVER returned, and the payment page for that obligation.
    await expect(page).toHaveURL(`/payment/${TOKEN}`);
    await expect(page.getByTestId('payment-page')).toBeVisible();
    await expect(page.getByTestId('payment-summary')).toBeVisible();
  });

  test('creates no second payment request or order', async ({ page }) => {
    const created: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (url.includes('proceed_to_payment') || url.includes('add_to_cart')) {
        created.push(url);
      }
    });

    await signInAsMockBuyer(page, { goTo: '/orders' });
    await page.getByTestId('pending-payment-pay-now').first().click();
    await expect(page.getByTestId('payment-page')).toBeVisible();

    // Pay Now RESOLVES. Anything that would mint a fresh obligation is a defect.
    expect(created).toEqual([]);
  });

  test('can then be paid through to a receipt', async ({ page }) => {
    // The whole abandoned-checkout journey, end to end: find it, reopen it, pay it.
    await signInWithMockFlags(page, 'razorpay=success', { goTo: '/orders' });

    await page.getByTestId('pending-payment-pay-now').first().click();
    await expect(page.getByTestId('payment-page')).toBeVisible();

    await page
      .locator('[data-testid="payment-method-option"][data-method-code="razorpay"]')
      .click();
    await page.getByTestId('payment-pay').click();

    await expect(page.getByTestId('payment-receipt')).toBeVisible();
    await expect(page.getByTestId('payment-status-label')).toContainText('Paid');
  });

  test('reports a refused Pay Now without leaving the page', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=pending-payment-link-unavailable', {
      goTo: '/orders',
    });

    await page.getByTestId('pending-payment-pay-now').first().click();

    await expect(page.getByTestId('pending-payments-error')).toBeVisible();
    await expect(page).toHaveURL('/orders');
  });
});

test.describe('nothing pending', () => {
  test('renders no section at all when nothing is owed', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=empty', { goTo: '/orders' });

    await expect(page.getByTestId('orders-empty')).toBeVisible();
    // An empty obligations box would be noise on a page that already says so.
    await expect(page.getByTestId('pending-payments')).toHaveCount(0);
  });

  test('keeps the order history when the obligations cannot be loaded', async ({ page }) => {
    await signInWithMockFlags(page, 'mockScenario=pending-payments-unavailable', {
      goTo: '/orders',
    });

    await expect(page.getByTestId('orders-list')).toBeVisible();
    await expect(page.getByTestId('pending-payments')).toHaveCount(0);
    // No error is put in front of the buyer about a section they did not ask for.
    await expect(page.getByTestId('orders-error')).toHaveCount(0);
  });
});
