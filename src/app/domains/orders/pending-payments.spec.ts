import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable } from 'rxjs';

import { MockServerSession } from '../../../mock-api/core/mock-server-session';
import { MOCK_ORDER_UNPAID } from '../../../mock-api/fixtures/orders.fixture';
import {
  MOCK_CHECKOUT_TOKEN,
  MOCK_PAYMENT_REQUEST,
  MOCK_PENDING_PAYMENTS,
  MOCK_SALES_INVOICE,
} from '../../../mock-api/fixtures/payment.fixture';
import { mockApiInterceptor } from '../../../mock-api/mock-api.interceptor';
import { MockApiScenario } from '../../../mock-api/scenarios/mock-scenario';
import { routes } from '../../app.routes';
import { yobCsrfInterceptor } from '../../foundation/network/csrf.interceptor';
import { YOB_API_CONFIG, type YobApiConfig } from '../../foundation/network/yob-api.config';
import { SessionStore } from '../../foundation/session/session.store';
import { OrdersApi } from './data/orders.api';
import { answerRouteContent } from '../content/route-content.testing';

/**
 * Pending Payments and Pay Now (API 3.15.0, Phase 34).
 *
 * The gap this closes: an obligation the buyer walked away from - or chose Pay Later
 * on - used to be unreachable from the storefront entirely. What these tests pin is
 * less the rendering than the two rules that make the feature safe:
 *
 * 1. **Pay Now reopens the same obligation.** It must never start a fresh checkout, or
 *    the buyer ends up owing for two orders.
 * 2. **The list carries no bearer token.** It may be cached or logged, so the
 *    credential is fetched per obligation on an explicit action.
 */

const CONFIG: YobApiConfig = { methodBasePath: '/api/method/', application: 'TEST_APP' };
const GET_PENDING = '/api/method/yob_storefront.api.order.get_pending_payments';
const GET_LINK = '/api/method/yob_storefront.api.order.get_payment_link';

describe('Pending payments', () => {
  // ==================================================================== API

  describe('OrdersApi', () => {
    let api: OrdersApi;
    let http: HttpTestingController;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: YOB_API_CONFIG, useValue: CONFIG },
        ],
      });
      api = TestBed.inject(OrdersApi);
      http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => {
      answerRouteContent(http);
      http.verify();
    });

    it('reads the list with no parameters at all', () => {
      api.getPendingPayments().subscribe();

      const req = http.expectOne((r) => r.url === GET_PENDING);
      expect(req.request.method).toBe('GET');
      // THE security shape of this endpoint: the customer comes from the session and
      // is the only filter. A parameter here would be a way to ask about someone else.
      expect(req.request.params.keys()).toEqual([]);
      req.flush({ message: { data: [], meta: { count: 0 } } });
    });

    it('parses an entry without inventing a token', () => {
      let parsed: readonly unknown[] = [];
      api.getPendingPayments().subscribe((entries) => (parsed = entries));

      http
        .expectOne((r) => r.url === GET_PENDING)
        .flush({ message: { data: MOCK_PENDING_PAYMENTS, meta: { count: 3 } } });

      expect(parsed).toHaveLength(3);
      const first = parsed[0] as Record<string, unknown>;
      expect(first['reference_doctype']).toBe('Sales Order');
      expect(first['payment_request']).toBe(MOCK_PAYMENT_REQUEST);
      // Published without a credential, and nothing here adds one.
      expect(Object.keys(first)).not.toContain('token');
      expect(Object.keys(first)).not.toContain('payment_url');
    });

    it('asks for a link by payment request alone, as a POST', () => {
      api.getPaymentLink(MOCK_PAYMENT_REQUEST).subscribe();

      const req = http.expectOne((r) => r.url === GET_LINK);
      // POST because the server may ROTATE the credential - a write, and one that must
      // not be cacheable or reachable without a CSRF token.
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ payment_request: MOCK_PAYMENT_REQUEST });
      req.flush({ message: { data: {} } });
    });

    it('sends no customer, order or invoice name when asking for a link', () => {
      api.getPaymentLink(MOCK_PAYMENT_REQUEST).subscribe();

      const req = http.expectOne((r) => r.url === GET_LINK);
      const body = req.request.body as Record<string, unknown>;
      for (const forbidden of ['customer', 'sales_order', 'reference_name', 'token']) {
        expect(body[forbidden]).toBeUndefined();
      }
      req.flush({ message: { data: {} } });
    });
  });

  // =================================================================== page

  describe('on the orders page', () => {
    let scenario: MockApiScenario;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter(routes, withComponentInputBinding()),
          provideHttpClient(withInterceptors([yobCsrfInterceptor, mockApiInterceptor])),
          provideHttpClientTesting(),
          { provide: YOB_API_CONFIG, useValue: CONFIG },
        ],
      });
      scenario = TestBed.inject(MockApiScenario);
      TestBed.inject(MockServerSession).signIn('TEST_APP', 'password');
      TestBed.inject(SessionStore).restore().subscribe();
    });

    afterEach(() => scenario.reset());

    async function open(url = '/orders') {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(url);
      await harness.fixture.whenStable();
      harness.fixture.detectChanges();
      const root = harness.fixture.nativeElement as HTMLElement;

      const settle = async () => {
        for (let i = 0; i < 4; i++) {
          await Promise.resolve();
        }
        harness.fixture.detectChanges();
        await harness.fixture.whenStable();
        harness.fixture.detectChanges();
      };

      return {
        root,
        settle,
        text: () => root.textContent ?? '',
        testId: (id: string) => root.querySelector(`[data-testid="${id}"]`),
        all: (id: string) => Array.from(root.querySelectorAll(`[data-testid="${id}"]`)),
        payNow: () =>
          Array.from(
            root.querySelectorAll('[data-testid="pending-payment-pay-now"]'),
          ) as HTMLButtonElement[],
      };
    }

    // ------------------------------------------------------------------ list

    it('lists what is still owed, above the order history', async () => {
      const view = await open();

      expect(view.testId('pending-payments')).not.toBeNull();
      expect(view.all('pending-payment-row')).toHaveLength(3);
      expect(view.testId('pending-payment-reference')?.textContent).toContain(MOCK_ORDER_UNPAID);
      // The order history is still there - this is a section, not a replacement page.
      expect(view.testId('orders-list')).not.toBeNull();
    });

    it('shows the remaining amount, not the full requested one', async () => {
      const view = await open();

      // The part-paid invoice row: 135 requested, 50 collected, 85 left to decide about.
      const remaining = view.all('pending-payment-remaining')[1]?.textContent ?? '';
      expect(remaining).toContain('85');
      expect(remaining).not.toContain('135');
    });

    it('names the document kind from the canonical field', async () => {
      const view = await open();

      const rows = view.all('pending-payment-row');
      expect(rows[0]?.getAttribute('data-reference-doctype')).toBe('Sales Order');
      expect(rows[1]?.getAttribute('data-reference-doctype')).toBe('Sales Invoice');
      expect(view.all('pending-payment-kind')[1]?.textContent).toContain('Invoice');
      expect(view.all('pending-payment-reference')[1]?.textContent).toContain(MOCK_SALES_INVOICE);
    });

    it('renders mapped collection wording, never raw accounting language', async () => {
      const view = await open();

      expect(view.all('pending-payment-status')[0]?.textContent).toContain('Awaiting payment');
      expect(view.all('pending-payment-status')[1]?.textContent).toContain('Partly paid');
      // This feature records collections without posting accounting entries, so no
      // wording may imply the ledger has moved.
      for (const forbidden of ['Posted', 'Journal', 'Payment Entry', 'ledger']) {
        expect(view.text()).not.toContain(forbidden);
      }
    });

    it('never puts a credential in the list', async () => {
      const view = await open();

      expect(view.text()).not.toContain(MOCK_CHECKOUT_TOKEN);
      expect(view.root.innerHTML).not.toContain(MOCK_CHECKOUT_TOKEN);
    });

    it('offers no action on a row the server says is not payable', async () => {
      const view = await open();

      // Three rows, two payable: the Processing one is shown with its status and no
      // button, rather than hidden as though the debt had gone away.
      expect(view.all('pending-payment-row')).toHaveLength(3);
      expect(view.payNow()).toHaveLength(2);
      expect(view.all('pending-payment-status')[2]?.textContent).toContain('in progress');
    });

    // --------------------------------------------------------------- pay now

    it('reopens the SAME obligation rather than starting a new checkout', async () => {
      const spy = vi.spyOn(TestBed.inject(OrdersApi), 'getPaymentLink');
      const view = await open();

      view.payNow()[0].click();
      await view.settle();

      // Asked about exactly the obligation the row carried...
      expect(spy).toHaveBeenCalledWith(MOCK_PAYMENT_REQUEST);
      // ...and navigated to the path the SERVER returned, not one composed here.
      expect(TestBed.inject(Router).url).toBe(`/payment/${MOCK_CHECKOUT_TOKEN}`);
      // Emphatically not a fresh checkout, which would create a second order.
      expect(TestBed.inject(Router).url).not.toContain('/checkout');
    });

    it('lands on the payment page for that obligation', async () => {
      const view = await open();

      view.payNow()[0].click();
      await view.settle();
      await view.settle();

      const root = view.root;
      expect(root.querySelector('[data-testid="payment-page"]')).not.toBeNull();
    });

    it('blocks every Pay Now while one request is in flight', async () => {
      // Two payable rows: opening a second obligation mid-navigation would land the
      // buyer on a payment page for a request they did not choose last.
      vi.spyOn(TestBed.inject(OrdersApi), 'getPaymentLink').mockReturnValue(
        new Observable<never>(),
      );
      const view = await open();

      view.payNow()[0].click();
      await view.settle();

      for (const button of view.payNow()) {
        expect(button.disabled).toBe(true);
      }
    });

    it('reports a refused Pay Now without leaving the page', async () => {
      scenario.scenario.set('pending-payment-link-unavailable');
      const view = await open();

      view.payNow()[0].click();
      await view.settle();

      expect(view.testId('pending-payments-error')).not.toBeNull();
      expect(view.text()).toContain('could not start that payment');
      expect(TestBed.inject(Router).url).toBe('/orders');
    });

    // ---------------------------------------------------------- empty, error

    it('renders nothing at all when nothing is owed', async () => {
      scenario.scenario.set('empty');
      const view = await open();

      // An empty obligations box would be noise on a page that already says the buyer
      // has no orders.
      expect(view.testId('pending-payments')).toBeNull();
    });

    it('keeps the order history when the obligations cannot be loaded', async () => {
      scenario.scenario.set('pending-payments-unavailable');
      const view = await open();

      expect(view.testId('pending-payments')).toBeNull();
      // The page's purpose still renders, and no error is put in front of the buyer
      // about a section they did not ask for.
      expect(view.testId('orders-list')).not.toBeNull();
      expect(view.testId('orders-error')).toBeNull();
    });

    // ----------------------------------------------------------- order badge

    it('badges the order row that still owes money', async () => {
      const view = await open();

      const rows = view.all('order-row');
      const unpaid = rows.find((row) => row.textContent?.includes(MOCK_ORDER_UNPAID));
      expect(unpaid?.querySelector('[data-testid="order-row-pending-payment"]')).not.toBeNull();

      // And only that one: an order with no obligation is not marked, and the invoice
      // obligation never matches an order row.
      expect(view.all('order-row-pending-payment')).toHaveLength(1);
    });
  });
});
