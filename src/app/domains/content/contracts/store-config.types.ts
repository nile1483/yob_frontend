/**
 * Store configuration contracts (`cms.get_config` and `cms.get_public_config`, API 3.19.0).
 *
 * ## Where these shapes come from
 *
 * The published schema for both endpoints is the generic `Success` envelope, so OpenAPI
 * alone does not describe either payload. The field sets below are taken from the two
 * places that do describe them: each operation's own 200 **example**, and the backend's
 * projectors in `api/cms.py`, which build both dictionaries key by key. Nothing here is
 * inferred from older frontend code, and nothing is invented - a field absent from both
 * sources is absent from these types.
 *
 * ## Two endpoints, one branding vocabulary
 *
 * Phase 35B added `cms.get_public_config` beside the authenticated `cms.get_config`
 * rather than opening the latter. The authenticated response keeps its application gate
 * and its full field set - company, warehouse, currency, price list, payment
 * configuration - and the public one publishes **exactly five** branding keys, each
 * identical in meaning to its authenticated counterpart.
 *
 * {@link StoreBrandingDto} is that shared vocabulary, and it is why one store, one logo
 * component, one footer and one favicon serve both shells: the fields the storefront's
 * chrome actually reads are the same ones whichever endpoint answered.
 *
 * The set grew by one in API 3.19.0 (`store_favicon`) and shrank by two in 3.18.0
 * (`default_terms_page`, `default_privacy_page`). It is maintained by hand on the backend
 * precisely so that growth is a decision rather than a side effect, and a test there pins
 * the public set; `e2e/branding-contract.spec.ts` pins it from this side.
 *
 * ## Everything a merchant has not configured is `null`
 *
 * This is the whole compatibility story for Phase 35. A store that has set no logo, no
 * copyright and no footer menu answers `null` for all three, and the storefront is
 * required to look exactly as it did before the fields existed. So each is typed
 * `| null` rather than optional: the key is always present, and its emptiness is a
 * value, not an absence to be guessed at.
 */

/**
 * The branding both config endpoints publish, with identical meaning.
 *
 * Exactly the five keys `cms.get_public_config` returns, and a subset of what
 * `cms.get_config` returns. The storefront's chrome - the brand mark, the browser tab's
 * icon, the footer line and the footer menu's key - reads nothing else, which is what
 * lets {@link StoreConfigStore} hand the same shape to both shells.
 */
export interface StoreBrandingDto {
  readonly store_name: string | null;

  /**
   * The merchant's logo, as a **site-relative public path** such as `/files/logo.png`,
   * or `null` when none is set.
   *
   * Same-origin by design, and deliberately not prefixed with an origin anywhere in this
   * application - that is what lets one build serve any deployment. Read through
   * `mediaUrl()`, the same helper every other backend image path goes through, because a
   * cleared Frappe `Attach Image` can arrive as `''` rather than `null`.
   *
   * **The storefront performs no file-security check of its own.** On the public
   * endpoint the backend re-validates the attachment at publication and answers `null`
   * for anything it cannot positively establish as a public file of the site - a private
   * path, a private `File` row, an absolute URL, a filesystem path. So an unsafe or
   * unverifiable logo arrives here as an ordinary absence and renders as the bundled
   * wordmark; there is nothing left for a client to validate, and inventing a second
   * check would only disagree with the first.
   *
   * Not new in 3.16.0. It has always been in the authenticated response; what Phase 35B
   * added was a visitor's ability to read it at all.
   */
  readonly store_logo: string | null;

  /**
   * The merchant's browser-tab icon, as a **site-relative public path** such as
   * `/files/favicon.ico`, or `null` when none is set (API 3.19.0).
   *
   * `.ico`, `.png` and `.svg` are the documented formats. The path is used unprefixed,
   * for the same reason `store_logo` is.
   *
   * **Published through the identical rule as {@link store_logo}** - the backend applies
   * one `public_logo_url()` helper to both fields, on both endpoints - so a private
   * attachment or a path with no `File` row behind it arrives as `null` rather than as a
   * path a visitor cannot read. `null` is therefore an ordinary value here, not an error,
   * and it means "keep the bundled icon".
   *
   * Independent of `store_logo` in every other sense: a merchant may configure either,
   * both or neither, and a favicon is not derived from the logo. Applied to the document
   * by `StoreFavicon`, which is the only thing in this application that touches
   * `<link rel="icon">`.
   */
  readonly store_favicon: string | null;

  /**
   * The merchant's footer line, **exactly as typed** (API 3.16.0).
   *
   * The server never formats a date into it: a `{year}` token arrives literal and is the
   * storefront's to resolve. Plain text - rendered through interpolation, never as
   * markup, whatever a merchant puts in it.
   */
  readonly footer_copyright: string | null;

  /**
   * The `menu_key` of the footer menu (API 3.16.0).
   *
   * **A key, not a docname, and not a tree.** It is resolved through whichever menu
   * endpoint matches the shell that read it: `cms.get_menu` for a signed-in buyer,
   * `cms.get_public_menu` for a visitor. There is no footer-specific menu *model* - both
   * answer the identical tree the header already renders, so one renderer serves both.
   *
   * A disabled or deleted menu answers `menu_not_found` there, which is how a merchant
   * turns the footer menu off without clearing this field - so that failure renders as no
   * footer menu rather than as an error.
   *
   * Independent of the header's menu in every sense: a different key, a different
   * request, and no shared state with {@link MenuStore}.
   */
  readonly footer_menu: string | null;
}

/**
 * The `data` payload of `cms.get_public_config` (API 3.17.0) - **PUBLIC**.
 *
 * Exactly {@link StoreBrandingDto} and nothing more. Typed as an alias rather than as a
 * wider interface on purpose: the backend builds this response field by field precisely
 * so that a field added to `YOB Store Settings` later cannot appear in it, and a type
 * that left room for one would invite a client to start reading it.
 *
 * Guest-accessible, so it is the only config the signed-out shell asks for.
 */
export type PublicStoreConfigDto = StoreBrandingDto;

/** One payment mode the merchant has allowed, as the config projects it. */
export interface StorePaymentModeDto {
  readonly mode_of_payment: string;
}

/**
 * The `data` payload of `cms.get_config`.
 *
 * Typed whole rather than narrowed to the three fields this phase reads: the endpoint
 * answers with all of it on every call, and a type that listed only what one feature
 * consumes would make the next reader believe the rest is not published.
 */
export interface StoreConfigDto extends StoreBrandingDto {
  readonly company: string | null;
  readonly store_domain: string | null;
  readonly default_warehouse: string | null;
  readonly default_currency: string | null;
  readonly default_price_list: string | null;
  readonly allow_guest_purchase: number;
  readonly allowed_payment_modes: readonly StorePaymentModeDto[];
}

/**
 * Resolve the `{year}` token a merchant may put in the footer copyright.
 *
 * The backend returns the string verbatim and will never substitute a date, so this is
 * the only place the current year enters that line.
 *
 * Non-destructive: it returns a new string and writes nothing back to the server. Every
 * occurrence is replaced, not just the first - a line reading
 * `© {year} Acme · est. {year}` is odd but not a reason to leave half of it unresolved.
 *
 * A blank or whitespace-only value resolves to `null`, so "nothing configured" and
 * "configured as spaces" render the same way: nothing at all.
 */
export function resolveCopyright(
  value: string | null | undefined,
  year: number = new Date().getFullYear(),
): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }

  return trimmed.replaceAll('{year}', String(year));
}
