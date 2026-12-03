import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable } from 'rxjs';

import { MockServerPayment } from '../../../mock-api/core/mock-server-payment';
import {
  MOCK_AMOUNT,
  MOCK_AMOUNT_PAISE,
  MOCK_BACKEND_SALES_ORDER,
  MOCK_CHECKOUT_TOKEN,
  MOCK_METHOD_PAY_LATER,
  MOCK_METHOD_RAZORPAY,
  MOCK_RAZORPAY_KEY,
  MOCK_RAZORPAY_ORDER_ID,
  MOCK_SALES_INVOICE,
  MOCK_SALES_ORDER,
} from '../../../mock-api/fixtures/payment.fixture';
import { mockApiInterceptor } from '../../../mock-api/mock-api.interceptor';
import {
  FAKE_RAZORPAY_PAYMENT_ID,
  FakeRazorpayCheckout,
} from '../../../mock-api/razorpay/fake-razorpay-checkout';
import { MockApiScenario } from '../../../mock-api/scenarios/mock-scenario';
import { routes } from '../../app.routes';
import { yobCsrfInterceptor } from '../../foundation/network/csrf.interceptor';
import { YOB_API_CONFIG, type YobApiConfig } from '../../foundation/network/yob-api.config';
import {
  isCartBacked,
  type PaymentMethodDto,
  type RazorpayOrderDto,
} from './contracts/payment.types';
import { PaymentApi } from './data/payment.api';
import { PaymentPage } from './pages/payment-page';
import { RazorpayCheckout } from './razorpay/razorpay-checkout';
import { answerRouteContent } from '../content/route-content.testing';

const CONFIG: YobApiConfig = { methodBasePath: '/api/method/', application: 'TEST_APP' };
const GET_CHECKOUT_DATA = '/api/method/yob_storefront.api.payment.get_checkout_data';
const PROCESS_PAYMENT = '/api/method/yob_storefront.api.payment.process_payment';
const VERIFY_PAYMENT = '/api/method/yob_storefront.api.payment.verify_payment';

describe('Payment', () => {
  // ==================================================================== API

  describe('PaymentApi', () => {
    let api: PaymentApi;
    let http: HttpTestingController;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: YOB_API_CONFIG, useValue: CONFIG },
        ],
      });
      api = TestBed.inject(PaymentApi);
      http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => {
    // Every content-bearing route asks for its merchant content on render.
    // Answering it keeps `verify()` meaningful for the requests these tests
    // are about - an unmatched one still fails.
    answerRouteContent(http);
    http.verify();
  });

    it('reads checkout data with the token as a query parameter', () => {
      api.getCheckoutData('tok-123').subscribe();

      const req = http.expectOne((r) => r.url === GET_CHECKOUT_DATA);
      expect(req.request.method).toBe('GET');
      expect(req.request.params.get('token')).toBe('tok-123');
      req.flush({ message: { data: { source_doctype: 'Cart' } } });
    });

    it('parses the Cart-backed shape', () => {
      let data: unknown;
      api.getCheckoutData('t').subscribe((v) => (data = v));

      http
        .expectOne((r) => r.url === GET_CHECKOUT_DATA)
        .flush({
          message: {
            data: {
              source_doctype: 'Cart',
              source_name: 'CART-1',
              payment_request: 'ACC-PRQ-1',
              amount: 135.0,
              currency: 'INR',
              payment_methods: [],
              cart: { name: 'CART-1', items: [] },
              contact: null,
              billing_address: { name: 'A', display: '<br>' },
              shipping_address: null,
              cart_updated: false,
              removed_items: [],
              price_updated_items: [],
            },
          },
        });

      expect(isCartBacked(data as never)).toBe(true);
    });

    it('parses the Sales-Order-backed shape, with addresses as name strings', () => {
      let data: { billing_address?: unknown; source_doctype?: string } | undefined;
      api.getCheckoutData('t').subscribe((v) => (data = v as never));

      http
        .expectOne((r) => r.url === GET_CHECKOUT_DATA)
        .flush({
          message: {
            data: {
              source_doctype: 'Sales Order',
              source_name: 'SAL-ORD-1',
              payment_request: 'ACC-PRQ-1',
              amount: 135.0,
              currency: 'INR',
              payment_methods: [],
              customer: 'C',
              company: 'Co',
              items: [
                {
                  item_code: 'X',
                  item_name: 'X name',
                  quantity: 1,
                  rate: 1,
                  amount: 1,
                  uom: 'Nos',
                },
              ],
              billing_address: 'ADDR-NAME-STRING',
              shipping_address: 'ADDR-NAME-STRING',
              contact_person: 'CONTACT-NAME',
              order_status: 'Draft',
              docstatus: 0,
            },
          },
        });

      expect(data?.source_doctype).toBe('Sales Order');
      // A string, not an object: the shapes genuinely differ.
      expect(typeof data?.billing_address).toBe('string');
      expect(isCartBacked(data as never)).toBe(false);
    });

    it('sends the method NAME, not its method_code', () => {
      api.processPayment('tok', MOCK_METHOD_RAZORPAY).subscribe();

      const req = http.expectOne(PROCESS_PAYMENT);
      // The regression this guards: sending `razorpay` answers payment_method_unsupported.
      expect(req.request.body).toEqual({ token: 'tok', payment_method: 'Razorpay' });
      expect((req.request.body as { payment_method: string }).payment_method).not.toBe(
        MOCK_METHOD_RAZORPAY.method_code,
      );
      req.flush({ message: { data: {} } });
    });

    it('sends only the token and the method', () => {
      api.processPayment('tok', MOCK_METHOD_PAY_LATER).subscribe();

      const req = http.expectOne(PROCESS_PAYMENT);
      const body = req.request.body as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(['payment_method', 'token']);
      for (const forbidden of [
        'amount',
        'currency',
        'cart',
        'sales_order',
        'customer',
        'payment_request',
        'order_id',
        'razorpay_order_id',
      ]) {
        expect(body[forbidden]).toBeUndefined();
      }
      req.flush({ message: { data: {} } });
    });

    it('sends no CSRF header when there is no session', () => {
      // Verified against the live bench: a guest POST to verify_payment reaches the
      // handler (validation_failed), while the same call carrying a `sid` cookie but
      // no CSRF header is refused by Frappe with CSRFTokenError.
      //
      // The interceptor conditions on whether a CSRF token exists, not on which
      // endpoint is being called - so a guest sends none, and a signed-in buyer paying
      // in the same browser sends one. Classifying by endpoint would have broken one
      // of those two journeys.
      api
        .verifyPayment({
          razorpay_order_id: 'order_1',
          razorpay_payment_id: 'pay_1',
          razorpay_signature: 'sig',
        })
        .subscribe();

      const req = http.expectOne(VERIFY_PAYMENT);
      expect(req.request.headers.has('X-Frappe-CSRF-Token')).toBe(false);
      req.flush({ message: { data: {} } });
    });

    it('verifies with exactly the three provider fields and no token', () => {
      api
        .verifyPayment({
          razorpay_order_id: 'order_1',
          razorpay_payment_id: 'pay_1',
          razorpay_signature: 'sig',
        })
        .subscribe();

      const req = http.expectOne(VERIFY_PAYMENT);
      expect(Object.keys(req.request.body as object).sort()).toEqual([
        'razorpay_order_id',
        'razorpay_payment_id',
        'razorpay_signature',
      ]);
      // The endpoint resolves by provider order id and HMAC; a token would be a bearer
      // credential it never asked for.
      expect((req.request.body as Record<string, unknown>)['token']).toBeUndefined();
      req.flush({ message: { data: {} } });
    });
  });

  // =================================================================== page

  describe('PaymentPage', () => {
    let scenario: MockApiScenario;
    let payment: MockServerPayment;
    let fakeRazorpay: FakeRazorpayCheckout;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter(routes, withComponentInputBinding()),
          provideHttpClient(withInterceptors([yobCsrfInterceptor, mockApiInterceptor])),
          provideHttpClientTesting(),
          { provide: YOB_API_CONFIG, useValue: CONFIG },
          // The same substitution the mock build makes, so tests never touch the real
          // third-party widget.
          { provide: RazorpayCheckout, useClass: FakeRazorpayCheckout },
        ],
      });
      scenario = TestBed.inject(MockApiScenario);
      payment = TestBed.inject(MockServerPayment);
      fakeRazorpay = TestBed.inject(RazorpayCheckout) as FakeRazorpayCheckout;
    });

    afterEach(() => {
      scenario.reset();
      payment.reset();
    });

    async function open(token = MOCK_CHECKOUT_TOKEN) {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(`/payment/${token}`);
      await harness.fixture.whenStable();
      const root = harness.fixture.nativeElement as HTMLElement;

      // The Razorpay stand-in reports through a `setTimeout`, like the real widget's
      // asynchronous callbacks, so flushing microtasks alone would never see it.
      const settle = async () => {
        for (let i = 0; i < 4; i++) {
          await Promise.resolve();
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
        harness.fixture.detectChanges();
        await harness.fixture.whenStable();
        harness.fixture.detectChanges();
      };
      await settle();

      return {
        harness,
        root,
        settle,
        /**
         * Remount the page against the same mock server, as a browser reload does.
         *
         * Navigating away and back rather than creating a second harness - only one is
         * allowed per test - and it is the more faithful simulation anyway: the
         * component is destroyed and rebuilt, the resource re-requests, and the mock
         * server's committed state persists exactly as a real backend's would.
         */
        reload: async () => {
          await harness.navigateByUrl('/session-unavailable');
          await harness.navigateByUrl(`/payment/${token}`);
          await settle();
        },
        page: harness.fixture.debugElement.query(By.directive(PaymentPage))
          .componentInstance as PaymentPage,
        text: () => root.textContent ?? '',
        testId: (id: string) => root.querySelector(`[data-testid="${id}"]`),
        all: (id: string) => Array.from(root.querySelectorAll(`[data-testid="${id}"]`)),
        methodRadios: () =>
          Array.from(
            root.querySelectorAll('[data-testid="payment-method-option"]'),
          ) as HTMLInputElement[],
        pay: () => root.querySelector('[data-testid="payment-pay"]') as HTMLButtonElement,
      };
    }

    // ------------------------------------------------------------ rendering

    it('renders a Cart-backed summary', async () => {
      const view = await open();

      expect(view.testId('payment-summary')).not.toBeNull();
      // The money block owns the amounts now; the summary no longer states one.
      expect(view.testId('payment-amount')).toBeNull();
      expect(view.testId('payment-money-requested')?.textContent).toContain('135');
      // A cart has no order status.
      expect(view.testId('payment-order-status')).toBeNull();
      expect(view.all('payment-line').length).toBe(1);
    });

    it('renders a Sales-Order-backed summary with no cart assumption', async () => {
      scenario.scenario.set('payment-committed');
      const view = await open();

      expect(view.testId('payment-summary')).not.toBeNull();
      expect(view.testId('payment-order-status')?.textContent).toContain('Draft');
      expect(view.testId('payment-source-reference')?.textContent).toContain(MOCK_SALES_ORDER);
      // Addresses arrive as bare names in this shape and are shown as such.
      expect(view.testId('payment-billing')?.textContent).toContain('Mock Trading Co-Billing');
      expect(view.all('payment-line').length).toBe(1);
    });

    it('never prints the backend HTML address block', async () => {
      const view = await open();

      expect(view.root.innerHTML).not.toContain('<br>');
      expect(view.text()).not.toContain('<br>');
    });

    // -------------------------------------------------------------- methods

    it('renders only the methods the server returned', async () => {
      scenario.scenario.set('payment-razorpay-only');
      const view = await open();

      const codes = view.methodRadios().map((r) => r.dataset['methodCode']);
      expect(codes).toEqual(['razorpay']);
      // Nothing here invents Pay Later as a always-available fallback.
      expect(view.text()).not.toContain('Pay Later');
    });

    it('renders a Pay-Later-only configuration', async () => {
      scenario.scenario.set('payment-paylater-only');
      const view = await open();

      expect(view.methodRadios().map((r) => r.dataset['methodCode'])).toEqual(['paylater']);
    });

    it('respects the server display order', async () => {
      const reversed: PaymentMethodDto[] = [
        { ...MOCK_METHOD_RAZORPAY, display_order: 1 },
        { ...MOCK_METHOD_PAY_LATER, display_order: 2 },
      ];
      payment.setEligibleMethods(reversed);
      const view = await open();

      expect(view.methodRadios().map((r) => r.dataset['methodCode'])).toEqual([
        'razorpay',
        'paylater',
      ]);
    });

    // ------------------------------------------------------------ pay later

    it('completes Pay Later without ever verifying', async () => {
      const verify = vi.spyOn(TestBed.inject(PaymentApi), 'verifyPayment');
      const view = await open();

      selectMethod(view.methodRadios(), 'paylater');
      await view.settle();
      view.pay().click();
      await view.settle();

      // The authoritative state, re-read after the commitment: an order exists and
      // nothing has been collected.
      expect(view.testId('payment-notice')?.getAttribute('data-notice')).toBe('order-placed');
      expect(view.testId('payment-status')?.getAttribute('data-collection-status')).toBe(
        'Awaiting Payment',
      );
      // Nothing was paid, so there is nothing to verify.
      expect(verify).not.toHaveBeenCalled();
    });

    it('reports Pay Later as unpaid, never as a successful payment', async () => {
      const view = await open();

      selectMethod(view.methodRadios(), 'paylater');
      await view.settle();
      view.pay().click();
      await view.settle();

      // "Awaiting payment", never anything success-flavoured: Pay Later moves no money.
      expect(view.testId('payment-status-label')?.textContent).toContain('Awaiting payment');
      expect(view.testId('payment-source-reference')?.textContent).toContain(MOCK_SALES_ORDER);
      expect(view.text()).not.toContain('Payment received');
      // And no receipt, because nothing has been collected.
      expect(view.testId('payment-receipt')).toBeNull();
    });

    // ------------------------------------------------------------- razorpay

    it('opens Razorpay with the server order id, key and provider amount', async () => {
      fakeRazorpay.setOutcome('hang');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();

      expect(fakeRazorpay.opens.length).toBe(1);
      const options = fakeRazorpay.opens[0];
      expect(options.order_id).toBe(MOCK_RAZORPAY_ORDER_ID);
      expect(options.key).toBe(MOCK_RAZORPAY_KEY);
      // Provider units, passed straight through - NOT the 135.00 business amount.
      expect(options.amount).toBe(MOCK_AMOUNT_PAISE);
      expect(options.amount).not.toBe(MOCK_AMOUNT);
    });

    it('never expects a Razorpay key secret', async () => {
      fakeRazorpay.setOutcome('hang');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();

      const options = fakeRazorpay.opens[0] as unknown as Record<string, unknown>;
      for (const forbidden of ['key_secret', 'secret', 'razorpay_key_secret']) {
        expect(options[forbidden]).toBeUndefined();
      }
    });

    it('verifies with the provider fields, then reports success', async () => {
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(view.testId('payment-notice')?.getAttribute('data-notice')).toBe('payment-received');
      // The AUTHORITATIVE receipt, re-read from the server rather than composed here.
      expect(view.testId('payment-status')?.getAttribute('data-collection-status')).toBe('Paid');
      expect(view.testId('payment-receipt')).not.toBeNull();
      expect(view.testId('payment-source-reference')?.textContent).toContain(MOCK_SALES_ORDER);
      // No payment action survives a settled obligation.
      expect(view.testId('payment-pay')).toBeNull();
    });

    it('shows nothing as paid until verification succeeds', async () => {
      const verifySpy = vi
        .spyOn(TestBed.inject(PaymentApi), 'verifyPayment')
        .mockReturnValue(new Observable<never>());
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(verifySpy).toHaveBeenCalled();
      // The provider callback fired, but the server has not confirmed anything.
      expect(view.testId('payment-receipt')).toBeNull();
      expect(view.testId('payment-notice')).toBeNull();
      expect(view.text()).not.toContain('Payment received');
    });

    it('does not display the signature anywhere', async () => {
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(view.text()).not.toContain('fake-signature-not-a-secret');
      expect(view.root.innerHTML).not.toContain('fake-signature-not-a-secret');
    });

    it('keeps the order and offers a retry when the buyer dismisses the modal', async () => {
      fakeRazorpay.setOutcome('dismiss');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(view.testId('payment-dismissed')).not.toBeNull();
      // Still payable: nothing collected, and the button is usable again - now worded
      // as a retry, because an attempt has been made.
      expect(view.testId('payment-receipt')).toBeNull();
      expect(view.pay().disabled).toBe(false);
      expect(view.pay().textContent).toContain('Try again');
    });

    it('the pay button cannot re-trigger a provider open', async () => {
      fakeRazorpay.setOutcome('hang');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      view.pay().click();
      view.pay().click();
      await view.settle();

      expect(fakeRazorpay.opens.length).toBe(1);
    });

    it('refuses a duplicate provider open even when the button is not what blocked it', async () => {
      // The disabled button is an affordance; this drives the handoff directly, the way
      // a stray callback or a race would. Two open modals against one order is the
      // hazard - the buyer could pay twice.
      fakeRazorpay.setOutcome('hang');
      const view = await open();

      const page = view.page as unknown as {
        openProvider: (order: RazorpayOrderDto) => Promise<void>;
      };
      const order: RazorpayOrderDto = {
        payment_method: 'razorpay',
        razorpay_key: MOCK_RAZORPAY_KEY,
        order_id: MOCK_RAZORPAY_ORDER_ID,
        amount: MOCK_AMOUNT_PAISE,
        currency: 'INR',
        reference_doctype: 'Sales Order',
        reference_name: MOCK_SALES_ORDER,
        sales_order: MOCK_SALES_ORDER,
        payment_request: 'ACC-PRQ-2026-00002',
      };

      await page.openProvider(order);
      await page.openProvider(order);
      await page.openProvider(order);

      expect(fakeRazorpay.opens.length).toBe(1);
    });

    it('reports a Checkout.js load failure safely', async () => {
      fakeRazorpay.setOutcome('load-failure');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(view.testId('payment-action-error')).not.toBeNull();
      expect(view.text()).toContain('could not open the payment window');
      expect(view.testId('payment-receipt')).toBeNull();
    });

    // ------------------------------------------------------------- failures

    it('treats a retryable provider failure as an order that survived', async () => {
      scenario.scenario.set('payment-provider-error');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();

      const error = view.testId('payment-action-error');
      expect(error).not.toBeNull();
      // The wording must not suggest the order failed, because it did not.
      expect(view.text()).toContain('order has been saved');
      expect(view.text()).not.toContain('Order creation failed');
      expect(view.testId('payment-preserved-order')?.textContent).toContain(MOCK_SALES_ORDER);
      // And a retry is available.
      expect(view.pay().disabled).toBe(false);
    });

    it('offers another method when the provider can never take this payment', async () => {
      // retryable: false with no sales order - nothing was committed and a retry would
      // fail identically, so a "try again" would strand the buyer.
      scenario.scenario.set('payment-provider-unavailable');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(view.text()).toContain('not available right now');
      expect(view.text()).not.toContain('order has been saved');
      // Not terminal: another method may work, so the list stays.
      expect(view.testId('payment-methods')).not.toBeNull();
    });

    it('stops offering payment once the obligation is already settled', async () => {
      scenario.scenario.set('payment-already-processed');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(view.text()).toContain('already been paid');
      // Terminal: a Pay button here would invite a second payment that must fail.
      expect(view.testId('payment-pay')).toBeNull();
      expect(view.testId('payment-methods')).toBeNull();
    });

    it('calls an unknown link invalid, and points at the account area', async () => {
      // BEFORE 3.15.0 this code also answered for a token revoked on settlement, so
      // the wording had to hedge towards "you already paid". A settled obligation now
      // renders as a receipt, so the only causes left are unknown and blank - and the
      // honest reading is that the link is not valid.
      const view = await open('a-revoked-token');

      expect(view.testId('payment-load-error')).not.toBeNull();
      expect(view.text()).toContain('not valid');
      expect(view.text()).not.toContain('already paid');
      expect(view.testId('payment-methods')).toBeNull();
      // An obligation may still be owed, and the account area is where it is found.
      expect(
        (view.testId('payment-go-to-orders') as HTMLAnchorElement | null)?.getAttribute('href'),
      ).toBe('/orders');
    });

    it('gives a stale payment request its own state and a way back to checkout', async () => {
      scenario.scenario.set('payment-stale');
      const view = await open();

      expect(view.testId('payment-load-error')).not.toBeNull();
      expect(view.text()).toContain('cart changed');
      // This page cannot mint a replacement obligation, so it points at the one that can.
      const link = view.testId('payment-return-to-checkout') as HTMLAnchorElement | null;
      expect(link).not.toBeNull();
      expect(link?.getAttribute('href')).toBe('/checkout');
      expect(view.testId('payment-methods')).toBeNull();
    });

    it('renders a public error state for an invalid token, without redirecting', async () => {
      const view = await open('not-a-real-token');

      expect(view.testId('payment-load-error')).not.toBeNull();
      expect(view.text()).toContain('not valid');
      // Public route: an unusable bearer token is not an authentication failure.
      expect(TestBed.inject(Router).url).toContain('/payment/');
      expect(TestBed.inject(Router).url).not.toContain('/login');
      // And the token itself is never echoed into the error.
      expect(view.testId('payment-load-error')?.textContent).not.toContain('not-a-real-token');
    });

    it('renders a public error state for an expired token', async () => {
      scenario.scenario.set('payment-token-expired');
      const view = await open();

      expect(view.testId('payment-load-error')).not.toBeNull();
      expect(view.text()).toContain('expired');
      expect(view.text()).not.toContain(MOCK_CHECKOUT_TOKEN);
      // An expired CREDENTIAL is not a closed obligation: Pay Now rotates it on the
      // same Payment Request, so the buyer is sent there rather than to a dead end.
      expect(view.testId('payment-go-to-orders')).not.toBeNull();
      expect(view.text()).toContain('Pending payments');
    });

    it('re-reads the authoritative methods when one is refused', async () => {
      scenario.scenario.set('payment-method-ineligible');
      const view = await open();

      expect(view.methodRadios().length).toBe(2);

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(view.testId('payment-action-error')).not.toBeNull();
      // The rejected method is gone, replaced by the server's current list.
      expect(view.methodRadios().map((r) => r.dataset['methodCode'])).toEqual(['paylater']);
      // And nothing is left selected, so the refused choice cannot be resubmitted.
      expect(view.pay().disabled).toBe(true);
    });

    // ---------------------------------------------------------- concurrency

    it('sends exactly one process_payment per click', async () => {
      fakeRazorpay.setOutcome('hang');
      const api = TestBed.inject(PaymentApi);
      const spy = vi.spyOn(api, 'processPayment');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      view.pay().click();
      await view.settle();

      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('refuses re-entry even when the button is not what blocked it', async () => {
      const api = TestBed.inject(PaymentApi);
      const spy = vi.spyOn(api, 'processPayment').mockReturnValue(new Observable<never>());
      const view = await open();

      selectMethod(view.methodRadios(), 'paylater');
      await view.settle();

      const page = view.page as unknown as { onPay: () => void };
      page.onPay();
      page.onPay();
      page.onPay();

      expect(spy).toHaveBeenCalledTimes(1);
    });

    // ------------------------------------------------------------ lifecycle

    it('survives the source changing from Cart to Sales Order across a reload', async () => {
      // Load one: nothing committed yet.
      fakeRazorpay.setOutcome('dismiss');
      const first = await open();
      expect(first.testId('payment-order-status')).toBeNull();

      selectMethod(first.methodRadios(), 'razorpay');
      await first.settle();
      first.pay().click();
      await first.settle();
      await first.settle();

      // The order is committed and the buyer walked away from the modal.
      expect(first.testId('payment-dismissed')).not.toBeNull();
      expect(payment.isCommitted()).toBe(true);

      // Load two, same token: the server now answers with the order-backed shape.
      await first.reload();

      expect(first.testId('payment-order-status')?.textContent).toContain('Draft');
      expect(first.testId('payment-source-reference')?.textContent).toContain(MOCK_SALES_ORDER);
      expect(first.testId('payment-load-error')).toBeNull();
      // Still payable, and no cart was needed to render any of it.
      expect(first.methodRadios().length).toBeGreaterThan(0);
    });

    // ---------------------------------------------------------- token safety

    it('never persists the token', async () => {
      const view = await open();

      selectMethod(view.methodRadios(), 'paylater');
      await view.settle();
      view.pay().click();
      await view.settle();

      const stored = [
        ...Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`),
        ...Object.keys(sessionStorage).map((k) => `${k}=${sessionStorage.getItem(k)}`),
      ].join('|');
      expect(stored).not.toContain(MOCK_CHECKOUT_TOKEN);
      expect(document.cookie).not.toContain(MOCK_CHECKOUT_TOKEN);
      // The URL is the designed home for it.
      expect(TestBed.inject(Router).url).toContain(MOCK_CHECKOUT_TOKEN);
    });

    // ------------------------------------------------- Phase 34: projections

    it('renders a merchant-raised Sales Order with display names and no docnames', async () => {
      scenario.scenario.set('payment-sales-order-source');
      const view = await open();

      expect(view.testId('payment-summary')?.getAttribute('data-source-kind')).toBe('sales_order');
      expect(view.testId('payment-source-reference')?.textContent).toContain(
        MOCK_BACKEND_SALES_ORDER,
      );
      expect(view.testId('payment-customer-name')?.textContent).toContain('Mock Trading Co');
      expect(view.testId('payment-document-date')).not.toBeNull();
      expect(view.testId('payment-document-total')?.textContent).toContain('135');
      expect(view.all('payment-line').length).toBe(1);

      // This projection publishes no docnames at all, and the page must not have
      // learned to expect them from the committed-cart shape.
      expect(view.testId('payment-billing')).toBeNull();
      expect(view.testId('payment-shipping')).toBeNull();
      expect(view.testId('payment-contact')).toBeNull();
    });

    it('offers no Pay Later on a merchant-raised order, because the server offers none', async () => {
      scenario.scenario.set('payment-sales-order-source');
      const view = await open();

      // Not a client rule: the eligible list simply has no offline method in it.
      expect(view.methodRadios().map((r) => r.dataset['methodCode'])).toEqual(['razorpay']);
    });

    it('renders a Sales Invoice with its own dates', async () => {
      scenario.scenario.set('payment-sales-invoice-source');
      const view = await open();

      expect(view.testId('payment-summary')?.getAttribute('data-source-kind')).toBe(
        'sales_invoice',
      );
      expect(view.testId('payment-source-reference')?.textContent).toContain(MOCK_SALES_INVOICE);
      expect(view.testId('payment-document-date')).not.toBeNull();
      expect(view.testId('payment-due-date')).not.toBeNull();
      // An invoice has no order status to show.
      expect(view.testId('payment-order-status')).toBeNull();
    });

    it('keeps the invoice accounting outstanding apart from what the link collects', async () => {
      // THE one thing the contract asks the UI not to blur. The fixture sets them to
      // different numbers deliberately, and they must appear under different labels.
      scenario.scenario.set('payment-sales-invoice-source');
      scenario.scenario.set('payment-sales-invoice-source');
      const view = await open();

      const accounting = view.testId('payment-invoice-accounting');
      expect(accounting).not.toBeNull();
      expect(accounting?.textContent).toContain('accounting records');
      // The accounting figure is inside its own labelled block...
      expect(view.testId('payment-accounting-outstanding')).not.toBeNull();
      // ...and is NOT the number the pay button acts on.
      expect(accounting?.querySelector('[data-testid="payment-money-payable-now"]')).toBeNull();
      expect(view.testId('payment-money')?.textContent).not.toContain('accounting');
    });

    // ----------------------------------------------------- Phase 34: states

    it('renders Awaiting Payment with a way to pay now', async () => {
      scenario.scenario.set('payment-awaiting');
      const view = await open();

      expect(view.testId('payment-status')?.getAttribute('data-collection-status')).toBe(
        'Awaiting Payment',
      );
      expect(view.testId('payment-status-label')?.textContent).toContain('Awaiting payment');
      expect(view.testId('payment-status-guidance')?.textContent).toContain('No payment has been taken');
      expect(view.pay()).not.toBeNull();
      expect(view.pay().textContent).toContain('Pay now');
    });

    it('renders Processing without inviting a duplicate attempt', async () => {
      scenario.scenario.set('payment-processing');
      const view = await open();

      expect(view.testId('payment-status')?.getAttribute('data-collection-status')).toBe(
        'Processing',
      );
      expect(view.testId('payment-status-guidance')?.textContent).toContain('already in progress');
      // Still payable per the server, so an action remains - worded as a retry.
      expect(view.pay().textContent).toContain('Try again');
    });

    it('renders Failed as not completed, with a retry against the same request', async () => {
      scenario.scenario.set('payment-failed');
      const view = await open();

      expect(view.testId('payment-status-label')?.textContent).toContain('not completed');
      expect(view.testId('payment-status-guidance')?.textContent).toContain('Nothing has been charged');
      expect(view.pay().textContent).toContain('Try again');

      // The retry uses the SAME token, so the server resolves the same obligation.
      const spy = vi.spyOn(TestBed.inject(PaymentApi), 'processPayment');
      selectMethod(view.methodRadios(), 'paylater');
      await view.settle();
      view.pay().click();
      await view.settle();

      expect(spy).toHaveBeenCalledWith(MOCK_CHECKOUT_TOKEN, expect.anything());
    });

    it('renders Partially Paid with every figure the server stated', async () => {
      scenario.scenario.set('payment-partially-paid');
      const view = await open();

      expect(view.testId('payment-status-label')?.textContent).toContain('Partly paid');
      expect(view.testId('payment-money-requested')?.textContent).toContain('135');
      expect(view.testId('payment-money-collected')?.textContent).toContain('50');
      expect(view.testId('payment-money-remaining')?.textContent).toContain('85');
      // A part payment has a receipt AND a balance to pay.
      expect(view.testId('payment-receipt')).not.toBeNull();
      expect(view.pay()).not.toBeNull();
    });

    it('shows a manual collection as recorded by us, not as an online payment', async () => {
      scenario.scenario.set('payment-partially-paid');
      const view = await open();

      expect(view.testId('payment-receipt-source')?.textContent).toContain('Recorded by us');
      expect(view.testId('payment-receipt-source')?.textContent).not.toContain('Paid online');
    });

    it('renders Cancelled as a status page with no payment action', async () => {
      scenario.scenario.set('payment-cancelled');
      const view = await open();

      expect(view.testId('payment-status')?.getAttribute('data-payable')).toBe('false');
      expect(view.testId('payment-status-label')?.textContent).toContain('Cancelled');
      expect(view.testId('payment-pay')).toBeNull();
      expect(view.testId('payment-methods')).toBeNull();
      // It is a page, not an error.
      expect(view.testId('payment-load-error')).toBeNull();
      expect(view.testId('payment-summary')).not.toBeNull();
    });

    // ------------------------------------------- Phase 34: persistent receipt

    it('renders a paid link as a receipt rather than an invalid-token error', async () => {
      scenario.scenario.set('payment-paid');
      const view = await open();

      // The behaviour this phase exists for: before 3.15.0 this answered
      // checkout_token_invalid and the page could only apologise.
      expect(view.testId('payment-load-error')).toBeNull();
      expect(view.testId('payment-status-label')?.textContent).toContain('Paid');
      expect(view.testId('payment-receipt')).not.toBeNull();
      expect(view.testId('payment-receipt-amount')?.textContent).toContain('135');
      expect(view.testId('payment-receipt-reference')?.textContent).toContain('pay_');
    });

    it('offers no second payment on a paid link, and still does not after a reload', async () => {
      scenario.scenario.set('payment-paid');
      const view = await open();

      expect(view.testId('payment-pay')).toBeNull();
      expect(view.testId('payment-methods')).toBeNull();

      await view.reload();

      expect(view.testId('payment-receipt')).not.toBeNull();
      expect(view.testId('payment-pay')).toBeNull();
      expect(view.testId('payment-load-error')).toBeNull();
    });

    it('publishes only a truncated provider reference', async () => {
      scenario.scenario.set('payment-paid');
      const view = await open();

      // The server truncates it; the page prints what it was given and reassembles
      // nothing. A full-length provider id would mean the page built one.
      const reference = view.testId('payment-receipt-reference')?.textContent ?? '';
      expect(reference).toContain('…');
      expect(view.text()).not.toContain('fake-signature-not-a-secret');
    });

    // ------------------------------------------ Phase 34: canonical reference

    it('describes the provider modal with the canonical reference, not the alias', async () => {
      // On an invoice obligation the deprecated alias carries an INVOICE name under a
      // field called sales_order. Reading it would mislabel the payment.
      scenario.scenario.set('payment-sales-invoice-source');
      fakeRazorpay.setOutcome('hang');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();

      expect(fakeRazorpay.opens[0].description).toBe(MOCK_SALES_INVOICE);
    });

    it('settles an invoice obligation and reports it as an invoice', async () => {
      scenario.scenario.set('payment-sales-invoice-source');
      const view = await open();

      selectMethod(view.methodRadios(), 'razorpay');
      await view.settle();
      view.pay().click();
      await view.settle();
      await view.settle();

      expect(view.testId('payment-notice')?.getAttribute('data-notice')).toBe('payment-received');
      expect(view.testId('payment-source-reference')?.textContent).toContain(MOCK_SALES_INVOICE);
      expect(view.testId('payment-receipt')).not.toBeNull();
    });
  });
});

/** Click the radio for a method code, as a buyer would. */
function selectMethod(radios: HTMLInputElement[], methodCode: string): void {
  const radio = radios.find((r) => r.dataset['methodCode'] === methodCode);
  if (radio === undefined) {
    throw new Error(`no method radio for ${methodCode}`);
  }
  radio.click();
}
