import { DOCUMENT, InjectionToken, Service, effect, inject } from '@angular/core';

import { StoreConfigStore } from './store-config.store';

/**
 * Ask the browser whether it can actually decode an image at `url`.
 *
 * Resolves `true` on a successful decode and `false` on any failure. It never rejects:
 * "cannot be loaded" is an expected answer here, not an exception.
 */
export type FaviconProbe = (url: string) => Promise<boolean>;

/**
 * How {@link StoreFavicon} checks a configured icon before showing it.
 *
 * A token rather than a bare `new Image()` so the three outcomes - loads, fails, still
 * pending - are all reachable in a unit test. The default implementation is the only one
 * the application ships.
 *
 * `<link rel="icon">` is why a probe exists at all: browsers do not fire `load` or
 * `error` on it, so there is no way to notice afterwards that the icon we pointed at was
 * a 404. An `Image` is the one element that will tell us, and asking it *first* means the
 * tab never flickers from the bundled icon to a broken one and back.
 */
export const FAVICON_PROBE = new InjectionToken<FaviconProbe>('FAVICON_PROBE', {
  providedIn: 'root',
  factory: (): FaviconProbe => (url) =>
    new Promise<boolean>((resolve) => {
      const image = new Image();
      // `onload` alone, deliberately: `naturalWidth` is 0 for an SVG with no intrinsic
      // size, which is a perfectly good favicon, so testing it would reject a
      // documented format.
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = url;
    }),
});

/** The documented favicon formats, mapped to the `type` hint a browser prefers. */
const FAVICON_TYPES: Readonly<Record<string, string>> = {
  ico: 'image/x-icon',
  png: 'image/png',
  svg: 'image/svg+xml',
};

/**
 * The `type` attribute for a favicon path, or `null` when the extension is unknown.
 *
 * The query string and fragment are stripped first - `/files/icon.png?v=2` is a `png`.
 * An unrecognised extension answers `null`, and the attribute is then removed rather than
 * guessed: a wrong `type` hint is worse than none, because some browsers trust it over
 * the bytes and skip the icon.
 */
export function faviconType(url: string): string | null {
  const path = url.split(/[?#]/)[0] ?? '';
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return FAVICON_TYPES[extension] ?? null;
}

/**
 * Points the browser tab's icon at the merchant's configured favicon (Phase 37B).
 *
 * The one place in this application that touches `<link rel="icon">`. There is no
 * favicon component, because a favicon is not rendered: it is a document-level effect
 * driven by {@link StoreConfigStore.storeFavicon}, so it follows the session for free and
 * is identical on the sign-in page, inside the authenticated storefront, on an anonymous
 * `/pages/:slug` and on the public payment route. No shell, page or route knows it exists.
 *
 * ## Why an effect on the store, and not a call from somewhere
 *
 * `storeFavicon()` already answers "whatever the current session is entitled to read",
 * and the store resets it when the audience changes. So signing in and signing out need
 * no wiring here at all: the effect re-runs with the new value, and a merchant who
 * configured a favicon for a public visitor keeps it through a sign-in because the
 * authenticated endpoint publishes the same field.
 *
 * Changing the setting in YOB Store Settings needs **no rebuild**: the path arrives in an
 * ordinary API response, and the bundle never names it.
 *
 * ## Three outcomes, and the bundled icon is the floor
 *
 * ```text
 * configured and loads     -> the merchant's icon
 * configured, will not load -> the bundled icon
 * null                     -> the bundled icon
 * ```
 *
 * `null` covers both "nothing configured" and "the backend refused to publish it" - a
 * private attachment or a path with no `File` row - because the contract deliberately
 * makes those the same answer. Angular adds no file-security check of its own; that
 * boundary is the server's.
 *
 * The bundled `href` and `type` are read **once**, before anything is written, so
 * restoring is exact rather than a second hardcoded path that could drift from
 * `index.html`.
 *
 * ## Stale answers cannot win
 *
 * A probe is asynchronous, so a slow one for the previous session's favicon can resolve
 * after a newer value has already arrived. Each run takes a generation number and a
 * resolved probe is discarded unless it is still the current one - the same reason the
 * config resource aborts its in-flight request when the audience changes.
 */
@Service()
export class StoreFavicon {
  private readonly store = inject(StoreConfigStore);
  private readonly document = inject(DOCUMENT);
  private readonly probe = inject(FAVICON_PROBE);

  /**
   * The icon link, created if `index.html` has none.
   *
   * A copied client project may well delete that line, and the feature should not
   * silently stop working because of it. {@link createdLink} records whether we made it,
   * so a fall back to the bundled icon removes the element again and leaves the document
   * exactly as it was found.
   */
  private readonly link: HTMLLinkElement;
  private readonly createdLink: boolean;

  /** `index.html`'s own icon, captured before the first write. */
  private readonly bundledHref: string | null;
  private readonly bundledType: string | null;

  /** What is on the document now, so an unchanged value is not rewritten. */
  private applied: string | null = null;

  /** Guards against a slow probe for a superseded configuration. */
  private generation = 0;

  constructor() {
    const existing = this.document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    this.createdLink = existing === null;

    if (existing === null) {
      const link = this.document.createElement('link');
      link.rel = 'icon';
      this.document.head.appendChild(link);
      this.link = link;
      // Nothing to restore to: removing the element we added returns the browser to its
      // own `/favicon.ico` convention, which is what it was using before.
      this.bundledHref = null;
      this.bundledType = null;
    } else {
      this.link = existing;
      this.bundledHref = existing.getAttribute('href');
      this.bundledType = existing.getAttribute('type');
    }

    effect(() => {
      const configured = this.store.storeFavicon();
      const generation = ++this.generation;

      if (configured === null) {
        this.restore();
        return;
      }

      void this.probe(configured).then((loadable) => {
        // Superseded while the browser was deciding: a sign-out, or a second config
        // response. The newer run owns the document.
        if (generation !== this.generation) {
          return;
        }

        if (loadable) {
          this.apply(configured);
        } else {
          this.restore();
        }
      });
    });
  }

  private apply(url: string): void {
    if (this.applied === url) {
      return;
    }

    this.applied = url;
    this.link.setAttribute('href', url);

    const type = faviconType(url);
    if (type === null) {
      this.link.removeAttribute('type');
    } else {
      this.link.setAttribute('type', type);
    }
  }

  private restore(): void {
    if (this.applied === null) {
      return;
    }

    this.applied = null;

    if (this.createdLink) {
      this.link.removeAttribute('href');
      this.link.removeAttribute('type');
      return;
    }

    this.setOrRemove('href', this.bundledHref);
    this.setOrRemove('type', this.bundledType);
  }

  private setOrRemove(attribute: string, value: string | null): void {
    if (value === null) {
      this.link.removeAttribute(attribute);
    } else {
      this.link.setAttribute(attribute, value);
    }
  }
}
