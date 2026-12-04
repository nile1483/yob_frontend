# YOB Storefront API Contract Notes

> ## The authoritative contract is `docs/api-handoff/`
>
> The backend handoff unpacked at **`docs/api-handoff/`** (generated 2026-08-13 from
> the running backend) is the single source of truth for frontend work. Start with
> its `FRONTEND-CONTRACT.md`.
>
> This file remains as the frontend's own commentary — why our layers are built the
> way they are — and `reference/api/` is kept for history only. **Where any of them
> disagrees with the handoff, the handoff wins.**
>
> One correction it forced, recorded here because this document previously stated the
> opposite: **`add_to_cart`'s `qty` is a DELTA**, added to the existing line
> (2 then 5 gives 7), and the call is **not idempotent**.

> **Phase 1 status: the live contract has been verified.** Sections below marked
> **VERIFIED** were captured from the running local stack on 2026-08-10. See
> `reference/api/live/README.md` and `reference/api/live/verified-responses.json`.
> Where this document and `reference/api/openapi.json` disagree, this document wins.

## 1. Source Files

This document is derived from:

- `reference/api/openapi.json`
- `reference/api/postman_collection.json`
- `reference/api/live/verified-responses.json` (captured, authoritative)

The source set currently contains 33 operations in both OpenAPI and Postman.

The OpenAPI description explicitly says this is a Frappe RPC-style API. Every response is wrapped by Frappe in an outer `message` object. The inner YOB envelope contains `data`, optional `notice`, optional `meta` on success, or `errors[]` on failure.

There is no `success` boolean. Frontend logic should branch on HTTP status and normalized YOB error codes.

## 2. Base URL and Local Development

OpenAPI server reference:

```text
https://storefront.local
```

Postman local variable:

```text
http://storefront.local:8080
```

For local Angular development, prefer browser calls to same-origin `/api/...` and use the Angular dev proxy to forward them to the already-working local YOB/Frappe edge endpoint.

This reduces CORS/session-cookie problems and keeps production code independent of a development host/port.

Do not hard-code `http://storefront.local:8080` throughout domain code.

## 3. Frappe/YOB Envelope - VERIFIED

The outer `message` wrapper **is always present** on YOB endpoint responses, for both
success and failure. The inconsistent OpenAPI examples that show only the inner
envelope are documentation defects, not a second wire format.

Success response:

```json
{
  "message": {
    "data": {},
    "notice": "Optional human-readable notice",
    "meta": {}
  }
}
```

Error response:

```json
{
  "message": {
    "errors": [
      {
        "code": "some_error_code",
        "detail": "Human-readable detail",
        "field": "optional_field",
        "details": {"correlation_id": "0246f04aea554d10"}
      }
    ]
  }
}
```

Verified envelope rules (from `yob_core/api/response.py`, confirmed on the wire):

- `data` is always present on success and may be an object, an array, or `null`.
- `notice` and `meta` are **omitted entirely** when empty. `get_session_context`
  returns no `notice` at all, so both must be optional in every type.
- `errors` is always a list and never appears alongside `data`.
- `field` and `details` are optional on each error. `cart_empty` has no `field`.
- There is no `success` flag. Branch on HTTP status, then on `errors[0].code`.
- Frappe may add its own keys **next to** `message` at the top level. Login adds
  `home_page` and `full_name`. Unknown top-level siblings must be ignored, not
  treated as a parse failure.

### 3a. The second, non-YOB failure shape - VERIFIED

Two request rejections happen inside Frappe *before* the YOB envelope exists, and
return a raw Frappe exception body with **no `message` wrapper and no `errors`
array**:

```json
{
  "exception": "frappe.exceptions.PermissionError: ...",
  "exc_type": "PermissionError",
  "exc": "<full python traceback as a JSON-encoded string>",
  "_server_messages": "<JSON-encoded list>"
}
```

| Situation | Status | `exc_type` |
| --- | --- | --- |
| Secure endpoint called with no session | 403 | `PermissionError` |
| Mutating call with a missing/stale CSRF token | 400 | `CSRFTokenError` |

Consequences the network layer must honour:

- Normalize this shape into the same typed frontend error. Branch on
  `exc_type` + HTTP status, never on the HTML-bearing `exception` text.
- Frappe's phrase *"Function X is not whitelisted"* is its generic wording for
  "whitelisted but not guest-allowed". It does not mean the endpoint is missing.
- The body carries a **full server traceback**. Never surface it to users and never
  log it verbatim.
- A non-JSON error body is also reachable: the edge proxy answers `421` with an HTML
  page for an unexpected `Host`. Do not assume every failure parses as JSON.

## 4. Authentication Model - VERIFIED

The API uses Frappe session-cookie authentication.

Observed `Set-Cookie` on successful login:

```text
sid=…; Expires=<+7d>; Max-Age=612000; HttpOnly; Path=/; SameSite=Lax
system_user=no; full_name=…; user_id=…; user_lang=en   (all Path=/; SameSite=Lax)
```

`sid` has **no `Domain` and no `Secure` attribute**: it is host-scoped and HttpOnly.
The SPA can neither read it nor needs to. Rules:

- the browser manages the `sid` cookie
- do not manually read/copy/store `sid` in localStorage
- because the cookie is host-scoped, the SPA and the API must share one origin - this
  is the real reason the dev proxy exists, not merely CORS convenience
- do not add `X-YOB-Original-Host` in Angular browser code; the edge proxy owns it

### 4a. The `application` parameter - RESOLVED

`application` is **required**, not optional as the OpenAPI file suggests. Omitting it
answers `422 validation_failed` with `field: "application"`.

| Endpoint | `application` |
| --- | --- |
| `login_with_password` | required (body) |
| `request_otp` | required (body) |
| `get_session_context` | required (query) |
| `login_with_otp` | not accepted - recovered from the challenge |

The value on the current local site is `STOREFRONT`. It identifies the calling
application, and a copied client project may be issued a different code, so it belongs
in environment configuration rather than hardcoded in domain code.

An unknown value answers `403 application_access_denied`.

### 4b. Session restore returns a non-YOB body for guests - VERIFIED

`get_session_context` is **not** guest-allowed. Calling it without a session returns
the raw Frappe `403 PermissionError` body from section 3a, not a YOB error envelope.

Session restore must map that specific shape to *guest*, not to a transport fault.

### 4c. Login rate limit - VERIFIED

`yob_auth` allows **10 password attempts per 300 s keyed on the username**, counted
*before* authentication, so successful logins consume the budget too. Exceeding it
answers `429 rate_limit_exceeded`, which is easy to mistake for a wrong password.
Sign-in UI should present `rate_limit_exceeded` distinctly from
`invalid_credentials`, and automated tests must not log in in a loop.

## 5. CSRF - VERIFIED

Authenticated non-GET operations require:

```text
X-Frappe-CSRF-Token
```

Verified token location - **`message.data.csrf_token`**, returned identically by
`login_with_password`, `login_with_otp` and `get_session_context`.

Frontend behavior:

```text
login/session restore
-> store csrf token in in-memory session state
-> csrf interceptor adds header to same-origin mutating YOB requests when token exists
```

Do not persist the CSRF token. A missing or stale token answers
`400` + `exc_type: "CSRFTokenError"`; the correct recovery is to re-run
`get_session_context`, **not** to log the user out.

### 5a. Verified session payload

`login_with_password`, `login_with_otp` and `get_session_context` all return the same
`data` payload, differing only in `authentication_method`
(`"password"` / the OTP method / `"session"`):

```json
{
  "authenticated": true,
  "authentication_method": "session",
  "user": {"name": "", "full_name": "", "user_image": null, "email": "", "mobile_no": null},
  "context": {"application": "STOREFRONT", "profile_doctype": "Customer", "profile_name": ""},
  "csrf_token": "…"
}
```

`roles` and `company` are deliberately withheld by the backend. Authorization is
re-decided server-side on every request, so the client must never gate on them.

`logout` returns `{"data": {"authenticated": false}, "notice": "Logout successful."}` -
wire-verified in Phase 3. Afterwards the same `sid` no longer resolves, so
`get_session_context` answers the raw Frappe 403 again and session restore correctly
reports guest.

### 5b. Session foundation (Phase 3)

`foundation/auth/auth.api.ts` wraps these endpoints; `foundation/session/session.store.ts`
owns the state. Behaviour worth knowing before building on it:

- Restore maps a `client_permission_denied` to guest - **contextually**, because
  `get_session_context` is not guest-allowed (see section 7b). Every other failure
  leaves the status `unknown` with `restoreError` set, so a backend outage or an
  `application_access_denied` can never masquerade as "signed out".
- Login establishes the session from its own response - the payload is byte-identical
  in shape to `get_session_context`, so a second round trip would be waste.
- Logout clears local state on success and on `client_permission_denied` (being
  refused `logout` means the session is already gone); any other failure propagates
  with local state untouched.
- Nothing is persisted. `provideAppInitializer` calls `restore()` before first render.
- Restore is bounded by `SESSION_RESTORE_TIMEOUT_MS` (10 s). Because it blocks
  bootstrap, a backend that accepts the connection and then never answers would
  otherwise leave the page permanently blank. On expiry the request is cancelled and
  the outcome is `unknown` + `restoreError` with code `client_request_timeout` -
  never guest - so `restore()` can simply be called again to retry. Only restoration
  is bounded; ordinary calls happen behind a rendered UI that shows its own pending
  state, so the network client stays untimed.

## 6. Central Network API - IMPLEMENTED (Phase 2)

`src/app/foundation/network/`:

```text
yob-api.types.ts     transport contracts: YobResponse<T>, YobErrorItem, query/body types
yob-api-error.ts     YobApiError, client error codes, normalizeYobFailure()
yob-api-client.ts    YobApiClient - URL building, message unwrapping, failure mapping
yob-api.config.ts    YobApiConfig, YOB_API_CONFIG token, provideYobNetwork()
csrf-token.store.ts  CsrfTokenStore - in-memory only
csrf.interceptor.ts  yobCsrfInterceptor
```

Surface:

```ts
get<T>(method: YobMethod, params?: YobQueryParams): Observable<YobResponse<T>>
post<T>(method: YobMethod, body?: YobRequestBody): Observable<YobResponse<T>>
```

Both resolve to `{data, notice?, meta?}` - Frappe's outer `message` is removed inside
the client, so **no domain code ever touches `message`**. Callers that only need the
payload use `.pipe(map(r => r.data))`.

Implementation decisions worth knowing:

- A method name must match `^[A-Za-z_]\w*(\.[A-Za-z_]\w*)+$`. An invalid name throws
  synchronously - it is a programming mistake, not a runtime API condition - which
  also stops a path segment or query string being smuggled in as a "method".
- The client observes the full `HttpResponse` so the real status is available for both
  success and the 2xx-with-`errors` anomaly below.
- `null`/`undefined` query params are dropped, so optional values can be passed
  straight through.
- `post` defaults its body to `{}`; several documented mutations take no arguments.
- **An `errors` array wins over a 2xx status.** The OpenAPI `get_item` 200 example is
  an error envelope, so status alone is not trusted.
- The single `as T` on `message.data` is the only cast in the transport layer. Runtime
  validation of domain payloads belongs to the domains.
- `withCredentials` is deliberately **not** set. The RPC path is relative, so requests
  are same-origin and the HttpOnly `sid` rides along automatically; enabling it would
  buy nothing now and would silently start sending credentials cross-origin if the
  base path ever became absolute. The client never reads or writes `document.cookie`.

Do not create a giant business `ApiService` containing every endpoint.
Each domain should own small focused API files that use the common network helper.

## 7. Error Shape - IMPLEMENTED (Phase 2)

```text
YobApiError extends Error
- kind          'yob' | 'frappe' | 'transport' | 'unexpected'
- httpStatus    number (0 when the request never completed)
- code          string  - first error's code, stable, safe to branch on
- detail        string  - first error's text, safe to display
- field?        string
- details?      Record<string, unknown>   - e.g. {correlation_id}
- errors        readonly YobErrorItem[]   - every error, not just the first
- frappeExcType?  string  - Frappe's exception class, on raw Frappe failures
- method?       string  - the RPC method, for diagnostics
```

Two deliberate departures from the original sketch:

- **No `original?` field.** Raw Frappe failures carry a full server traceback in `exc`
  and `_server_messages`; keeping a reference would put it one careless
  `console.error(err)` away from leaking. Nothing from the raw body is copied onto the
  error - not the traceback, not the HTML-bearing `exception` string. The intended
  debugging path is the server Error Log, which `details.correlation_id` links to.
- **`errors` is a list.** `errors_response()` can return several, and a form needs all
  of them. `code`/`detail`/`field` remain conveniences for `errors[0]`.

`kind` exists so infrastructure (retry, session recovery, logging) can distinguish a
backend refusal from a broken connection without string-matching codes. Pages should
still branch on `code`.

### 7a. Client-synthesised codes

Failures the backend does not describe get a code prefixed `client_`, which can never
collide with the backend registry, so a reader always knows the code was inferred:

```text
client_network_unavailable   status 0 - offline, DNS, connection refused, proxy down
client_request_timeout       connection accepted but no answer within the caller's bound
client_unreadable_response   non-JSON body (edge 421) or a broken envelope
client_permission_denied     403 + exc_type PermissionError
client_csrf_token_invalid    400 + exc_type CSRFTokenError
client_unexpected_failure    any other Frappe exception, or an unclassifiable failure
```

### 7b. HTTP status and exception type do not establish session state

**A raw Frappe 403 `PermissionError` has endpoint-dependent meaning.** Proven against
the real bench, which returns exactly that response in two unrelated situations:

| Caller | Same wire response means |
| --- | --- |
| guest calling `get_session_context` | no session |
| **authenticated** user calling `get_category` on a category with items | Frappe role permission on the `Item` doctype is missing |

Status and `exc_type` are identical in both. The bodies differ only in human-readable
text inside the traceback, which is never parsed - matching on strings like
`"No permission for Item"` would be brittle and would mean retaining unsafe
`_server_messages`.

So the network layer reports the neutral **`client_permission_denied`** and draws no
conclusion about the session. It previously emitted `client_session_required` here,
which was wrong: a signed-in user browsing a refused catalog page would have been
treated as signed out.

**Authentication semantics live in the auth/session layer.** `SessionStore` reads a
permission denial as guest in exactly two places, because in each the *operation*
supplies the meaning the response cannot:

- `restore()` - `get_session_context` is not guest-allowed, so being refused it
  answers the question "who am I?"
- `signOut()` - being refused `logout` means the session being ended is already gone

Nowhere else may infer session state from a permission denial. `YobApiError` has no
`isSessionFailure`: the question cannot be answered from the failure alone.

Explicit YOB envelope codes are untouched by all of this. A `403` carrying
`application_access_denied` keeps that code - the backend named its own semantic, and
collapsing it into the generic one would lose it.

The full stable code registry is recorded in
`reference/api/live/verified-responses.json` under `stable_error_codes`, sourced from
`yob_core/api/errors.py`, `yob_auth/api/response.py` and
`yob_storefront/api/response.py`. It is far larger than the four codes the OpenAPI
examples happen to show, and covers catalog, cart, coupons, contacts/addresses,
orders, checkout and payment.

Codes that change frontend behaviour rather than just messaging:

```text
application_access_denied   valid session, wrong/untrusted domain - NOT session expiry, do not log out
rate_limit_exceeded         429 on login - distinct from invalid_credentials
internal_server_error       carries details.correlation_id, worth surfacing for support
```

Do not switch UI behavior on error message text when a stable code exists.

Generic UI can display `detail`.
Domain pages can react to `code` when needed.

## 8. Endpoint Inventory

### Auth - 5

```text
GET  yob_auth.api.auth.get_session_context        secure
POST yob_auth.api.auth.login_with_otp             public
POST yob_auth.api.auth.login_with_password        public
POST yob_auth.api.auth.logout                     secure + CSRF
POST yob_auth.api.auth.request_otp                 public
```

Verified request inputs (all listed fields are required, not optional):

```text
get_session_context: application (query)
login_with_otp:      challenge_id, otp
login_with_password: application, username, password
request_otp:         application, identifier, method
logout:              empty body
```

Success payloads are now verified - see section 5a. `request_otp`'s `data` keys are
the one remaining unknown in this group; OTP is not exercisable on the current bench.
Its `notice` is deliberately non-committal so a client cannot infer whether an account
exists, so never branch on it.

### Address and contact - 8

```text
POST yob_storefront.api.address.add_address                 secure + CSRF
POST yob_storefront.api.address.delete_address              secure + CSRF
POST yob_storefront.api.address.delete_contact              secure + CSRF
GET  yob_storefront.api.address.get_addresses               secure
GET  yob_storefront.api.address.get_contact_for_customer    secure
GET  yob_storefront.api.address.get_contacts                secure
POST yob_storefront.api.address.update_address              secure + CSRF
POST yob_storefront.api.address.update_contact              secure + CSRF
```

Documented concrete inputs:

```text
delete_address: name?
delete_contact: name?
get_contact_for_customer: customer? query
```

The empty request bodies in the OpenAPI/Postman source are now resolved from the
backend implementation (`yob_storefront/api/address.py`):

```text
add_address:    address_title, address_type, address_line1, address_line2,
                city, state, country, pincode, email, phone, fax,
                is_primary_address, is_shipping_address, disabled,
                tax_category, gstin, gst_category, gst_state, gst_state_number
update_address: the same fields plus a required `name`
update_contact: name, salutation, first_name, last_name, designation,
                company, gender, email, phone
```

Notes: `address_type` defaults to `Billing`; `is_primary_address`,
`is_shipping_address` and `disabled` are `cint()`-coerced so send `0`/`1`; address
`email` maps to backend `email_id` and contact `company` maps to `company_name`.

Field *names* are settled. Allowed *values* for `address_type`, `gst_category` and
`tax_category` are still unverified - confirm those before shipping a write form.

`get_addresses` and `get_contacts` are now **wire-verified** (2026-08-12) against real
records. Both return an array in `data` with `meta.count` and a `notice`. Address rows
carry `name, address_title, address_type, address_line1, address_line2, city, state,
pincode, country, is_primary_address, is_shipping_address, display`; contact rows carry
`name, full_name, salutation, first_name, last_name, gender, company_name, designation,
email, phone`, with `email`/`phone` flattened from the first row of their child tables.

`display` is the backend's pre-rendered address block and **contains HTML** - `<br>`
tags, and on the verified bench the customer's GSTIN. Never bind it as markup.

Frappe's own Address doctype requires `address_line1`, `city`, `country` and
`address_type`; the storefront defaults `address_type` and derives `address_title` from
the Customer link when absent. Because `add_address` wraps everything in a bare
`except Exception`, a Frappe mandatory-field failure surfaces as a generic
`500 internal_server_error` rather than a `validation_failed` naming the field - so a
client that omits its own required-field checks gives the user nothing to act on.
`add_contact` does check `first_name` itself and reports it properly.

Both creates answer `201`. `add_contact`'s reply omits `full_name`, so re-read the list
rather than adopting the created record for display.

### Cart - 9

```text
POST yob_storefront.api.cart.add_to_cart                    secure + CSRF
POST yob_storefront.api.cart.apply_coupon                   secure + CSRF
POST yob_storefront.api.cart.clear_cart                     secure + CSRF
GET  yob_storefront.api.cart.get_cart                       secure
POST yob_storefront.api.cart.remove_coupon                  secure + CSRF
POST yob_storefront.api.cart.remove_from_cart               secure + CSRF
POST yob_storefront.api.cart.set_cart_billing_address       secure + CSRF
POST yob_storefront.api.cart.set_cart_contact               secure + CSRF
POST yob_storefront.api.cart.set_cart_shipping_address      secure + CSRF
```

Inputs:

```text
add_to_cart: item_code?, qty? (default 1) - qty is a DELTA, added to the
             existing line; NOT idempotent, never auto-retry.
             NO uom, conversion_factor or warehouse is ever sent: ERPNext
             owns all three. Can answer 409 `cart_item_uom_changed` with
             details.item_code / existing_uom / current_uom when the line
             is held in a unit the item no longer sells in - a definite
             refusal, so no retry and no re-read; the buyer removes the
             line and adds the product again.
apply_coupon: code?
clear_cart: empty body
remove_coupon: empty body
remove_from_cart: item_code?
set_cart_billing_address: billing_address?
set_cart_contact: contact_person?
set_cart_shipping_address: shipping_address?
```

**The `set_cart_*` endpoints do not return a cart** - wire-verified 2026-08-12. Each
answers with an acknowledgement of the field it changed, and nothing else:

```text
set_cart_contact          -> {"contact_person": "..."}
set_cart_billing_address  -> {"billing_address": "...", "shipping_address": "..."}
set_cart_shipping_address -> {"shipping_address": "..."}
```

Only `get_cart` runs `build_cart_response`, so a selection must be followed by a
`get_cart` to learn the new totals, `is_shippable` and reconciliation. Two further
verified behaviours: `set_cart_billing_address` copies billing into shipping when
shipping is empty (which is why it echoes both), and `set_cart_shipping_address`
answers `shipping_not_applicable` - with no `field` - when the cart is not shippable.

Address and contact selection errors are 422 and name their field:
`contact_required`, `contact_invalid`, `billing_address_required`,
`billing_address_invalid`, `shipping_address_required`, `shipping_address_invalid`. A
record that does not exist and one belonging to another customer answer **identically**;
do not let the UI reveal the difference.

The documented cart response includes server reconciliation fields:

```text
cart_updated
price_updated_items
removed_items
uom_changed_items        (backend Phase 23B-5U)
```

`uom_changed_items` lists item codes whose line is held in a UOM the item no longer sells
in. The backend does **not** restate the line in the new unit, so this is a condition to
report, not an edit that already happened - and it is deliberately not folded into
`cart_updated`.

Verified live: those three fields are present on a **plain `get_cart` load**, not only
after a mutation, so reconciliation must be handled on every cart response.

The verified `get_cart` envelope wraps the cart in a container:

```text
data.cart                 the cart document (name, currency, totals, status, items[], …)
data.contact              resolved contact or null
data.billing_address      resolved address or null
data.shipping_address     resolved address or null
data.cart_updated         boolean
data.removed_items        array
data.price_updated_items  array
```

The UI must treat the returned cart as authoritative after every cart mutation/load and be able to notify the user when the backend changes/removes items or updates prices.

Do not update only a local line item and assume backend totals/pricing remain unchanged.

Still unverified: the **line-item shape inside `cart.items`** - the bench cart is
empty. Capture it before building the cart domain (Phase 10).

`ordered_on` is a naive `YYYY-MM-DD HH:MM:SS.ffffff` string with no timezone marker;
do not feed it to `new Date()` and assume UTC.

### Catalog - 5

```text
GET yob_storefront.api.catalog.get_categories      secure
GET yob_storefront.api.catalog.get_category        secure
GET yob_storefront.api.catalog.get_items           secure   (Phase 22B-2)
GET yob_storefront.api.catalog.get_item            secure
GET yob_storefront.api.catalog.resolve_variant     secure   (Phase 24B - ASSUMED VERB)
```

Inputs:

```text
get_categories: parent_slug? query
get_category: slug?, qty? query
get_items: scope_type, scope_value, search, filters (JSON), sort, page_size, cursor, qty
get_item: slug?, qty? query
resolve_variant: template, attributes (JSON object), qty
```

**`get_item` answers one of two payloads** since Phase 24B: an ordinary salable item, or
an Item Template carrying `is_template: 1`, `is_purchasable`, `attributes[]` and
`variants[]`. `variants[]` holds the combinations that **actually exist** - it is not the
cross-product of the attribute values, and a client must never treat it as one. A resolved
item may also carry `variant_of` and the echoed `selected` map.

`resolve_variant` is the **only** authority on variant identity: the client sends the
template code and the chosen attribute values, and the reply is a fully priced item whose
`name` is the SKU. Clients must not construct, concatenate or guess an item code, and must
not treat the family matrix as transaction authority - it can be stale, and the resolver
refuses with `variant_not_available` when it is. Other documented refusals:
`variant_attributes_required`, `variant_family_unsupported` (Manufacturer-based families).

**Confirmed against API 3.3.0 (Phase 24D-2).** The backend published the canonical
package into `reference/api/` and `docs/api-handoff/`; `resolve_variant` is a **GET**
taking `template` (required), `attributes` (required, JSON object URL-encoded) and `qty`
(optional, defaults to 1), and all three variant refusals are **422**.
`variant_family_unsupported` is raised by **`get_item`**, not the resolver. Those files are
the authority - this section is a summary of them and is never edited to disagree.

Listing rows (`get_items`) additionally carry `has_variants` and `price_state`
(`priced` | `select_options`). A family is one row; its children are not listed
separately, and `select_options` means **no price may be shown or derived** - not a
cheapest variant, not a "from" figure. On such a row **every money field is `null`**, along
with `uom` and `conversion_factor`: ERPNext cannot price a template, so there is no answer
rather than an answer of zero.

`add_to_cart` revalidates the SKU server-side and refuses a family's own code with
`item_is_template` (422), or a disabled/discontinued/orphaned variant with
`item_not_purchasable` (422).

Catalog examples show B2B pricing information such as:

```text
base_price
discount_amount
discount_percentage
pricing_rule_label
rate
net_amount
tax_amount
total_amount
uom                (selling UOM - what a price is per; get_items too, since 23B-5U)
conversion_factor  (stock units per selling unit; metadata, never a client calculation)
stock_uom          (stock-keeping UOM - what actual_qty is counted in)
stock_qty          (get_item: qty expressed in stock_uom, computed by the backend)
```

This means Angular must NOT recreate pricing rules, discount rules, tax calculations **or
UOM conversions**. A price label uses `uom`; a stock figure uses `stock_uom`; nothing is
multiplied by `conversion_factor` in the browser.

Quantity can affect server pricing, but item detail does **not** re-price per quantity
(Phase 23B-2): the displayed figure is the backend's standalone preview at its own default
quantity, and the transaction rate is settled when the whole cart is priced as one
document. See the Phase 23B-2 entry in `docs/PROJECT-STATE.md`.

The `get_item` success shape is resolved from `yob_storefront/api/catalog.py` and
recorded in `reference/api/live/verified-responses.json`. Points that will bite:

- the item slug is returned as **`custom_slug`** by `get_item` but as **`slug`** in
  `get_category`'s item rows - the names genuinely differ between the two endpoints
- `pricing` is a nested object duplicating most top-level pricing fields and adding
  `item`, `selling_price_list`, `total_discount`, `pricing_rules`; prefer the
  top-level fields
- `available_rules` is a list of human-readable offer label **strings**, not objects
- `get_item` returns no `meta`
- `thumbnail`, `banner` and `image` are raw stored paths, **not absolute URLs** - the
  backend's `get_url()` calls are currently commented out, so the frontend must
  resolve them
- an unknown `parent_slug` on `get_categories` answers `200` with `data: []`, not `404`

The reason the OpenAPI 200 example holds an `internal_server_error` body is that
`get_item`'s `try/except` is commented out in the backend, so an unexpected fault
there escapes as a raw Frappe 500 instead of the YOB envelope. Still true today.

### Checkout - 1

```text
POST yob_storefront.api.checkout.proceed_to_payment    secure + CSRF
```

The body is empty. The success shape is resolved from
`yob_storefront/api/checkout.py`:

```json
{"message": {"data": {"payment_url": "/payment/<token>",
                      "payment_request": "PREQ-…",
                      "token": "<token>"},
             "notice": "Proceed to payment"}}
```

Status is `201` when a Payment Request is created and `200` when an open one is
reused. `payment_url` is a **relative SPA path**, so the public payment route must own
`/payment/:token`. The token expires one hour after issue.

Precondition failures, in the order the backend checks them - all `422` unless noted:

```text
cart_not_found              404
cart_empty                  (wire-verified)
contact_required            field=contact_person
billing_address_required    field=billing_address
shipping_address_required   field=shipping_address, only when the cart is shippable
```

**Both success statuses are captured in reference 2.0.0** at verification level `test`:
`201` when an obligation was created (first checkout, or a replacement because the cart
changed) and `200` when an open one was reused, possibly with a rotated credential. The
**bodies are identical**, and the frontend must behave identically - created versus
reused, supersession and rotation are server business and never surface to the buyer.

The request has **no body at all**. The browser never sends an amount, currency, cart
id, customer, fingerprint or payment method; the server derives everything from the
session. That is the security property of the endpoint: a Payment Request is an
immutable financial obligation, and a client that could name the amount could name the
wrong one.

`proceed_to_payment` does **not** commit the cart. It issues or reuses the obligation;
the cart becomes a Sales Order later, inside `payment.process_payment`, once a method
is chosen. Never mark a cart ordered locally on the strength of this call.

Because it issues and revokes real financial obligations, it is **excluded from
`scripts/live-smoke.mjs`** and from any ordinary automated run against a live bench.

### Store/CMS config - 1

```text
GET yob_storefront.api.cms.get_config    secure
```

The example includes fields such as:

```text
allow_guest_purchase
allowed_payment_modes
company
default_currency
default_price_list
default_warehouse
footer_copyright
footer_menu
store_domain
store_logo
store_favicon
store_name
```

Verified live. Confirmed authenticated, so it cannot bootstrap public sign-in pages.
Since API 3.17.0 that is what `cms.get_public_config` is for; this endpoint's gate is
unchanged.

**Since API 3.16.0** the response carries `footer_copyright` and `footer_menu`, both
`null` on a store where the merchant has configured nothing. `footer_copyright` is
returned **exactly as typed** - a `{year}` token is left literal and the storefront
resolves it - and `footer_menu` is a `menu_key` for the existing `cms.get_menu`, not a
docname and not a second menu endpoint. `store_logo` is unchanged and pre-dates that
release: a site-relative public path, consumed unprefixed.

**Since API 3.18.0** the response no longer carries `default_terms_page` or
`default_privacy_page`. Both were links to Frappe `Web Page` records that nothing
resolved; they were removed from `YOB Store Settings` along with them. Nothing consumed
them, so there is no fallback - a merchant's legal pages are `YOB Storefront Page`
documents reached through the footer menu at `/pages/:slug`, and the storefront hardcodes
no legal slug and serves no legal page of its own.

This endpoint stays authenticated, and Phase 35B did **not** weaken it: it carries the
company, warehouse, currency, price list and payment configuration that only a signed-in
buyer may see. A visitor reads `cms.get_public_config` instead - see below.

### Public store branding - 1

```text
GET yob_storefront.api.cms.get_public_config    public
```

Input: none.

Added in API 3.17.0, and the branding behind the signed-out shell - the frame around an
anonymous `/pages/:slug` and the sign-in screen, both of which previously rendered with
no logo, no footer copyright and no footer navigation.

**Exactly five keys** since API 3.19.0, always present, each `null` when unconfigured,
and each identical in meaning to its `get_config` counterpart:

```text
store_name
store_logo
store_favicon
footer_copyright
footer_menu
```

It is **not** a public `get_config`. It carries no company, warehouse, currency, price
list, payment configuration or domain, and the backend builds it field by field so a
field added to `YOB Store Settings` later cannot appear in it by accident. Type it as a
closed shape, and do not start reading a wider field from the public shell.

`store_logo` **and `store_favicon`** are additionally **re-validated at publication**
here: anything the backend cannot positively establish as a public attachment of the site
- a private path, a private `File` row, an absolute URL, a filesystem path - is answered
as `null`. So an unsafe or unverifiable attachment arrives as an ordinary absence and the
storefront renders its bundled wordmark or keeps its bundled icon. The client performs no
file-security check of its own.

One helper, applied to each field independently, and on **both** endpoints - so a refused
logo says nothing about the favicon, and neither shell can show an attachment the other
was refused.

**Since API 3.19.0** the set carries `store_favicon`: the browser tab's icon, a
site-relative public path in `.ico`, `.png` or `.svg`, used unprefixed like the logo.
`null` means "keep the bundled icon" and covers both an unconfigured store and a refused
attachment. Angular applies it from `StoreFavicon`, the one place that touches
`<link rel="icon">`; changing the setting needs no rebuild, because the path arrives in
this response and the bundle never names it.

`footer_menu` is a `menu_key`, not a tree. Resolve it through `cms.get_public_menu`.

### Public storefront menu - 1

```text
GET yob_storefront.api.cms.get_public_menu    public
```

Input: `menu_key` query, required.

Added in API 3.17.0. Same resolver, same `MenuResponse` shape and same publishing rules
as `cms.get_menu`, so one client renderer serves both shells.

**It is deliberately not a public `get_menu`.** `cms.get_menu` is unchanged and still
application-gated; it answers for *any* enabled menu, so opening it would publish the
merchant's whole category navigation to anyone who guessed a key. This endpoint instead
narrows *which* menus it will answer for: only a menu the merchant has explicitly
designated public, which today means the one selected as `YOB Store Settings.footer_menu`
and returned by `cms.get_public_config`. The client proposes a key and the server
authorises it.

A key that is **not public**, a disabled menu and a menu that does not exist all answer
the same `menu_not_found` (404), so this cannot be used to enumerate a merchant's menus
and nothing may branch on the difference. `validation_failed` (422) for a missing key.

The storefront must never ask this endpoint for the header menu.

### Public storefront page - 1

```text
GET yob_storefront.api.cms.get_public_page    public
```

Input: `slug` query, required.

Added in API 3.16.0, and the **only** page endpoint a guest may call. Same
`PageResponse` shape as the authenticated `cms.get_page`, and narrower in every
direction: no session, no application access, no Customer; published pages only, with
an unpublished page and an unknown slug answering one indistinguishable
`page_not_found` (404); and `product_grid` and `target_progress` blocks dropped before
projection, because each describes one buyer. A page holding one still serves its other
blocks, so the same slug legitimately returns fewer blocks to a visitor than to a
signed-in buyer.

`cms.get_page` is untouched and still requires the storefront Customer. The storefront
serves `/pages/:slug` from whichever endpoint the visitor's session allows.

`allow_guest_purchase` arrives as the integer `0`/`1`, not a JSON boolean - true of
Frappe check fields generally (`is_group`, `is_primary_address`, `is_shippable`, …).
Type them as numbers and coerce at the edge; do not declare them `boolean`.

### Orders - 2

```text
GET yob_storefront.api.order.get_order_details    secure
GET yob_storefront.api.order.get_orders           secure
```

Input:

```text
get_order_details: order_id? query
```

The list example includes:

```text
name
transaction_date
delivery_date
status
grand_total
```

`get_order_details` returns at least these `data` keys (from
`yob_storefront/api/order.py`):

```text
name customer status transaction_date delivery_date currency
original_total discount subtotal net_total tax grand_total rounded_total
contact_person contact_email contact_mobile
billing_address_name shipping_address_name payment_terms_template
```

`original_total` and `discount` are computed server-side from the order lines - do not
recompute them. Orders not owned by the caller answer identically to non-existent ones
(`404 order_not_found`), deliberately, so the endpoint cannot be used to probe.

The item and payment-log sections of the response were not fully enumerated; capture a
real order before typing the full detail DTO (Phase 15).

### Public payment - 3

```text
GET  yob_storefront.api.payment.get_checkout_data    public
POST yob_storefront.api.payment.process_payment      public
POST yob_storefront.api.payment.verify_payment       public
```

Inputs:

```text
get_checkout_data: token? query
process_payment: token?, payment_method?
verify_payment: razorpay_order_id?, razorpay_payment_id?, razorpay_signature?
```

These endpoints are explicitly unauthenticated in the current OpenAPI contract and therefore belong in a public token-based payment flow, not behind the secure-route guard.

The presence of Razorpay verification fields is part of the current API contract; do not expose secrets or perform signature verification in Angular. The backend verification endpoint owns verification.

### Authenticated payment methods - 1

```text
GET yob_storefront.api.payment_method.get_payment_methods    secure
```

Inputs:

```text
customer?
company?
order_amount?
```

The endpoint summary explicitly describes payment methods available to the authenticated customer.

## 9. Security Summary

Current source inventory:

```text
33 total operations
27 session-protected operations
6 public operations
15 operations explicitly requiring X-Frappe-CSRF-Token
```

Public operations are currently:

```text
login_with_otp
login_with_password
request_otp
get_checkout_data
process_payment
verify_payment
```

Do not infer public/private routing from endpoint names; keep it aligned with the security contract.

## 10. Dev Proxy Requirement - VERIFIED ENVIRONMENT

The target local flow is unchanged:

```text
browser
-> http://storefront.local:4200
-> Angular dev server
-> /api proxy
-> http://storefront.local:8080
-> YOB edge proxy
-> Frappe
```

The backend half is verified and already running. It is **not** Docker - it is a
user-space nginx plus a local Frappe bench:

```text
~/yob-edge/nginx.conf     nginx on :8080
    server_name _              -> 421 Misdirected Request  (deliberate)
    server_name storefront.local -> 127.0.0.1:8000, sets:
        Host                 $host
        X-Frappe-Site-Name   yob.localhost
        X-YOB-Original-Host  $host
        X-YOB-Client-IP      $remote_addr
    server_name erp.local        -> same Frappe, proves header-strip control

~/frappe_local/frappe-bench   site yob.localhost
    apps: frappe erpnext payments india_compliance yob_core yob_auth yob_storefront

~/yob-edge/smoke.sh       backend smoke test for this exact setup
```

### 10a. Implemented dev proxy - VERIFIED WORKING

`proxy.conf.json`, wired into `angular.json` under `serve.options.proxyConfig`.

```json
"/api": {
  "target": "http://127.0.0.1:8080",
  "changeOrigin": false,
  "secure": false,
  "headers": { "Host": "storefront.local" }
}
```

The three decisions that make it work, none of them obvious:

- **Target is an IP, Host is a name.** The edge selects its vhost purely from the
  Host header and answers `421` for anything else, so `Host: storefront.local` is
  mandatory - but that name resolves nowhere inside WSL, so targeting it directly
  fails to connect. Targeting `127.0.0.1:8080` and asserting the Host explicitly
  satisfies both constraints at once.
- **`changeOrigin` must stay off.** It overwrites the outgoing Host with the
  *target's* host, and http-proxy applies it *after* `headers`, so enabling it would
  silently replace `storefront.local` with `127.0.0.1:8080` and every call would
  return `421`.
- **Never set `X-YOB-Original-Host` in the proxy.** The edge is the only component
  trusted to assert it; setting it client-side is exactly the spoof its config
  defends against. Pointing the proxy straight at Frappe on `:8000` to "simplify"
  produces `403 application_access_denied` on every authenticated call.

`/files` is proxied on the same terms because the API returns image references as raw
stored paths rather than absolute URLs (see section 8, catalog).

Verified through the running dev server: `ping` 200, public YOB endpoints returning
the correct envelope and status, login succeeding with `Set-Cookie: sid` passed
through unmodified, and an authenticated `get_config` returning 200 - which only
happens if the edge saw the storefront vhost and added `X-YOB-Original-Host`.

### 10b. Hosts entry still required for `storefront.local:4200`

`storefront.local` resolves nowhere. Serving on `localhost:4200` works today because
the proxy no longer depends on name resolution, but to browse the SPA *as*
`storefront.local` - which is what makes the host-scoped `sid` cookie behave exactly
as in production - add to the hosts file of the machine running the browser
(`C:\Windows\System32\drivers\etc\hosts` on Windows, `/etc/hosts` on Linux):

```text
127.0.0.1  storefront.local
```

`serve.options.allowedHosts` already lists `storefront.local`; without it Vite answers
"Blocked request" for any host it does not recognise. It is a deliberate allow-list of
one, not `true` - an unlisted host is still refused.

Do not solve a proxy/DNS problem by adding trusted backend headers in Angular.

## 11. Mock API Contract

Mock handlers should intercept the same `/api/method/...` URLs used in production code.

Mocks must return the verified outer Frappe wrapper and inner YOB envelope.

Example mock success after verification:

```json
{
  "message": {
    "data": [],
    "meta": {"count": 0},
    "notice": "Categories loaded"
  }
}
```

Example mock failure after verification:

```json
{
  "message": {
    "errors": [
      {
        "code": "category_not_found",
        "detail": "Category not found.",
        "field": "slug"
      }
    ]
  }
}
```

Both example shapes above are now confirmed against the live API, so mock handlers can
be written against them directly.

Mock scenarios must use real documented error codes when available - the full registry
is in `reference/api/live/verified-responses.json`.

Mock mode must also be able to reproduce the **raw Frappe failure shape** from section
3a, not only the YOB envelope. The unauthenticated (403 `PermissionError`) and
missing-CSRF (400 `CSRFTokenError`) scenarios are exactly the ones where the
application's error handling is most likely to be wrong, so a mock that only ever
returns the tidy envelope would hide the bug it exists to catch.

### 11a. Implemented (Phase 4)

`src/mock-api/` - see `docs/ARCHITECTURE.md` section 20 for structure, the enable
switch, and the rule that domain code never branches on mock mode.

Auth handlers reproduce the verified contract rather than a convenient
approximation:

- `get_session_context` requires `application` (422 `validation_failed` without it)
  and answers the **raw Frappe 403** when there is no session, so `SessionStore`
  resolves guest through exactly the path it uses against Frappe.
- `login_with_password` is public and needs no CSRF token, matching the backend.
  Wrong credentials give `invalid_credentials` at 401; a blank field gives
  `validation_failed` at 422 with the offending `field`.
- `logout` requires a CSRF token that matches the one issued at login, so
  `CsrfTokenStore` and `yobCsrfInterceptor` are genuinely exercised. A missing or
  stale token produces the raw Frappe 400 `CSRFTokenError`.

There is no mock `sid` cookie. Frappe issues one to recognise a browser across
requests; a mock serving a single browser has nothing to recognise, and the frontend
never reads that cookie either way because it is HttpOnly. Session identity lives in
`MockServerSession`, behind the interceptor, so the application still learns who it is
only by asking.

## 12. Do Not Auto-Generate a Full Client Yet

The current OpenAPI document is excellent as an endpoint/security/reference inventory, but it is not yet strongly typed enough for high-quality automatic TypeScript client generation:

- success/error schemas are generic envelopes
- many endpoint-specific success schemas are not declared
- several request bodies are empty/incomplete
- some examples omit the documented outer wrapper
- `get_item` has an error example under its 200 response

Therefore, initially implement small handwritten typed domain API files over one Frappe-aware `YobApiClient`.

Revisit OpenAPI code generation later if the specification gains endpoint-specific request/response schemas.

## 13. First Live API Verification - DONE (2026-08-10)

Captured to `reference/api/live/verified-responses.json`. Results:

| Check | Result |
| --- | --- |
| actual outer wrapper | `message`, always present on YOB endpoints |
| CSRF token location | `message.data.csrf_token` |
| cookie behavior | `sid`: HttpOnly, Path=/, SameSite=Lax, no Domain, no Secure |
| HTTP status behavior | real and meaningful: 200/201/400/401/403/404/422/429/500 |
| error envelope location | `message.errors[]`, plus a second raw-Frappe shape (§3a) |
| notice/meta location | inside `message`, both omitted when empty |
| `application` usage | required on login/OTP-request/session-context; `STOREFRONT` here |
| logout / mutations vs token | verified: no token -> 400 `CSRFTokenError`; with token -> accepted |
| successful `get_item` shape | resolved from backend source (§8 catalog) |
| checkout transition response | resolved: `{payment_url, payment_request, token}` |

Wire-verified: `login_with_password`, `get_session_context`, `get_config`,
`get_categories`, `get_cart`, `get_orders`, `get_addresses`, `get_contacts`,
`get_payment_methods`, and the errors `validation_failed`, `category_not_found`,
`order_not_found`, `checkout_token_invalid`, `cart_empty`,
`application_access_denied`, raw-Frappe 403, raw-Frappe 400 CSRF, edge 421.

Source-verified only, because the bench has **no catalog, order, address or contact
data**: successful `get_category`, `get_item`, `get_order_details`, a non-empty
`get_cart`, `proceed_to_payment` success, `request_otp` / `login_with_otp` payloads,
and the address/contact write bodies. These are derived from the installed backend
implementation, which is stronger than the OpenAPI examples but is still not a wire
capture. **Re-capture them once demo data is seeded, before freezing the affected DTOs
and mock fixtures.**

Credentials for the local environment live in `~/yob-edge/smoke.sh` and are
deliberately not stored in this repository.

### 13a. Re-verifying against the live edge

`scripts/live-smoke.mjs` drives the same relative `/api/method/...` URLs the client
builds, through the dev proxy and the edge, and asserts that every wire shape the
normalizer branches on still occurs - success envelope with `data`/`notice`/`meta`,
YOB 422/404 errors, raw Frappe 403 and 400, the CSRF header being accepted, and the
non-JSON 421. It takes the password from the environment and stores nothing.

```bash
npx ng serve & YOB_SMOKE_PASSWORD='…' node scripts/live-smoke.mjs
```

It never addresses Frappe on `:8000`. Run it after any change to the network
foundation, the proxy, or the edge configuration. Remember the 10-attempts/300 s login
rate limit: the script logs in once.
