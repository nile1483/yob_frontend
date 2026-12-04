import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';

/**
 * The Phase 35A branding, footer and public-page contract, as the storefront consumes it
 * (mirrors at API 3.19.0).
 *
 * A pure read of the mirrors and of Angular's own source from disk; nothing here mounts a
 * page. What it defends is the handful of claims that would otherwise fail silently, each
 * of which a browser test against a mock cannot catch:
 *
 * 1. the three public endpoints are published as **guest** operations, and the three
 *    authenticated ones still require a session;
 * 2. `get_public_config` publishes **exactly five** branding keys, and `get_config`
 *    publishes the same five among its own;
 * 3. a `storefront_page` destination's `href` is documented as always null, which is why
 *    Angular owns the `/pages/` prefix;
 * 4. **Angular adds no origin to the logo or favicon path.** A mock serving same-origin
 *    assets would pass either way; a grep is what holds the line;
 * 5. **the anonymous page route calls the public endpoint, and the footer uses the
 *    existing menu endpoint.** Both are one-line mistakes that a fixture could hide;
 * 6. there is no root `/:slug` route and no hardcoded legal slug.
 */

interface Schema {
  readonly type?: string;
  readonly description?: string;
  readonly nullable?: boolean;
  readonly enum?: readonly string[];
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly $ref?: string;
}

interface Operation {
  readonly description?: string;
  readonly summary?: string;
  readonly security?: readonly Record<string, unknown>[];
  readonly parameters?: readonly {
    readonly name: string;
    readonly in?: string;
    readonly required?: boolean;
  }[];
  readonly responses?: Record<string, { readonly content?: Record<string, { schema?: Schema }> }>;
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

const BRANDING_SOURCES = [
  'src/app/widgets/store-logo/store-logo.ts',
  'src/app/domains/content/state/store-favicon.ts',
  'src/app/domains/content/data/cms.api.ts',
  'src/app/widgets/storefront-footer/storefront-footer.ts',
  'src/app/domains/content/state/store-config.store.ts',
  'src/app/domains/content/contracts/store-config.types.ts',
  'src/app/domains/content/pages/storefront-page.ts',
  'src/app/domains/content/public-page.routes.ts',
];

function operation(method: string, verb: 'get' | 'post'): Operation {
  const path = REFERENCE.paths[`/api/method/${method}`];
  expect(path, `${method} is published`).toBeDefined();
  const op = path![verb];
  expect(op, `${method} publishes a ${verb}`).toBeDefined();
  return op!;
}

/** The `message.data` of an operation's published 200 example. */
function exampleData(method: string): Record<string, unknown> {
  const op = REFERENCE.paths[`/api/method/${method}`]?.['get'] as unknown as {
    responses?: Record<
      string,
      { content?: Record<string, { example?: { message?: { data?: Record<string, unknown> } } }> }
    >;
  };

  const data = op?.responses?.['200']?.content?.['application/json']?.example?.message?.data;
  expect(data, `${method} publishes a 200 example`).toBeDefined();
  return data!;
}

test.describe('branding and public page contract (Phase 35A)', () => {
  test('the mirrors are 3.19.0 and identical', () => {
    expect(REFERENCE.info.version).toBe('3.19.0');
    expect(HANDOFF.info.version).toBe(REFERENCE.info.version);
    expect(JSON.stringify(HANDOFF)).toBe(JSON.stringify(REFERENCE));
  });

  /* --------------------------------------------------------- the endpoints */

  test('get_public_page is a guest GET taking a slug', () => {
    const op = operation('yob_storefront.api.cms.get_public_page', 'get');

    // An empty security requirement object is how OpenAPI spells "no authentication".
    // This is the only page endpoint a visitor can call, and that is the whole point.
    expect(op.security).toEqual([{}]);

    const slug = op.parameters?.find((parameter) => parameter.name === 'slug');
    expect(slug?.in).toBe('query');
    expect(slug?.required).toBe(true);

    // Same envelope as the authenticated page, which is what lets one renderer serve both.
    const schema = op.responses?.['200']?.content?.['application/json']?.schema;
    expect(schema?.$ref).toBe('#/components/schemas/PageResponse');

    // And the two facts Angular must not re-implement or contradict.
    expect(op.description).toContain('CUSTOMER-SCOPED BLOCKS ARE OMITTED');
    expect(op.description).toContain('page_not_found');
  });

  test('get_page is unchanged and still needs a session', () => {
    const op = operation('yob_storefront.api.cms.get_page', 'get');

    // The authenticated contract was deliberately not weakened to serve guests.
    expect(op.security).toEqual([{ sessionCookie: [] }]);
  });

  test('get_config publishes the two new fields and still needs a session', () => {
    const op = operation('yob_storefront.api.cms.get_config', 'get');

    expect(op.security).toEqual([{ sessionCookie: [] }]);
    // The limitation the public shell lives with: branding is behind application access.
    expect(op.description).toContain('AUTHENTICATED STOREFRONT');

    expect(op.description).toContain('footer_copyright');
    expect(op.description).toContain('footer_menu');
    // The year is ours to resolve; the server never formats a date into that string.
    expect(op.description).toContain('{year}');
    // `footer_menu` is a menu_key for the endpoint that already exists.
    expect(op.description).toContain('cms.get_menu');
    // And the logo is pre-existing rather than new in this release.
    expect(op.description).toContain('store_logo');
  });

  test('the authenticated example carries the same branding keys', () => {
    const example = exampleData('yob_storefront.api.cms.get_config');

    // The payload schema is the generic Success envelope, so these examples are the only
    // published description of the field sets Angular types.
    expect(Object.keys(example)).toContain('footer_copyright');
    expect(Object.keys(example)).toContain('footer_menu');
    expect(Object.keys(example)).toContain('store_logo');
    expect(Object.keys(example)).toContain('store_name');
    // ...and everything a visitor may not read.
    expect(Object.keys(example)).toContain('default_price_list');
  });

  test('the CMS surface is three pairs and route content, and nothing else', () => {
    const cmsPaths = Object.keys(REFERENCE.paths).filter((path) => path.includes('.cms.'));

    // Phase 35 added three public siblings and nothing more. A footer-specific menu API
    // would mean two ways to read one menu projection; a public `get_config` would mean
    // the authenticated one had been weakened.
    expect(cmsPaths.sort()).toEqual([
      '/api/method/yob_storefront.api.cms.get_config',
      '/api/method/yob_storefront.api.cms.get_menu',
      '/api/method/yob_storefront.api.cms.get_page',
      '/api/method/yob_storefront.api.cms.get_public_config',
      '/api/method/yob_storefront.api.cms.get_public_menu',
      '/api/method/yob_storefront.api.cms.get_public_page',
      '/api/method/yob_storefront.api.cms.get_route_content',
    ]);
  });

  test('the three public endpoints are guest operations', () => {
    for (const method of [
      'yob_storefront.api.cms.get_public_config',
      'yob_storefront.api.cms.get_public_menu',
      'yob_storefront.api.cms.get_public_page',
    ]) {
      // An empty security requirement object is how OpenAPI spells "no authentication".
      expect(operation(method, 'get').security, `${method} is public`).toEqual([{}]);
    }
  });

  test('the three authenticated endpoints still require a session', () => {
    for (const method of [
      'yob_storefront.api.cms.get_config',
      'yob_storefront.api.cms.get_menu',
      'yob_storefront.api.cms.get_page',
    ]) {
      // Phase 35B added siblings beside these rather than weakening any of them. A
      // regression here would publish the merchant's whole navigation and transactional
      // configuration to anyone.
      expect(operation(method, 'get').security, `${method} is gated`).toEqual([
        { sessionCookie: [] },
      ]);
    }
  });

  test('get_public_config publishes exactly the five branding keys', () => {
    const op = operation('yob_storefront.api.cms.get_public_config', 'get');

    expect(op.parameters ?? []).toHaveLength(0);
    expect(op.description).toContain('PUBLIC (GUEST)');
    // Not a public `get_config`, and the document says so.
    expect(op.description).toContain('NOT a public `cms.get_config`');

    const example = exampleData('yob_storefront.api.cms.get_public_config');
    expect(Object.keys(example).sort()).toEqual([
      'footer_copyright',
      'footer_menu',
      'store_favicon',
      'store_logo',
      'store_name',
    ]);

    // The fields the authenticated config carries and this one deliberately does not. A
    // client that started reading one from the public shell would break in production,
    // where a mock that happened to include it would not.
    for (const withheld of [
      'company',
      'default_currency',
      'default_price_list',
      'default_warehouse',
      'store_domain',
      'allowed_payment_modes',
    ]) {
      expect(Object.keys(example), `${withheld} is not published publicly`).not.toContain(withheld);
    }

    // `footer_menu` is a key for the public menu endpoint, not a tree.
    expect(op.description).toContain('cms.get_public_menu');
    // And the logo is re-checked at publication, which is why Angular needs no file
    // validation of its own.
    expect(op.description).toContain('A private File is refused at save');
  });

  test('get_public_menu takes a key and authorises it server-side', () => {
    const op = operation('yob_storefront.api.cms.get_public_menu', 'get');

    const key = op.parameters?.find((parameter) => parameter.name === 'menu_key');
    expect(key?.in).toBe('query');
    expect(key?.required).toBe(true);

    // Identical shape to the authenticated menu, which is what lets one renderer serve
    // both shells.
    const schema = op.responses?.['200']?.content?.['application/json']?.schema;
    expect(schema?.$ref).toBe('#/components/schemas/MenuResponse');

    // The client proposes, the server authorises - and the three refusals are one answer,
    // so nothing may branch on the difference.
    expect(op.description).toContain('The client proposes a key and the server authorises it');
    expect(op.description).toContain('menu_not_found');
  });

  test('a storefront_page destination publishes a null href by contract', () => {
    const destination = REFERENCE.components.schemas['Destination'];
    const href = destination?.properties?.['href'];

    // This is why the `/pages/` prefix is Angular's to build: there is no backend route
    // to use, by design, so the route can change without a data migration.
    expect(href?.description).toContain('always null for `storefront_page`');
    expect(href?.description).toContain('/pages/:slug');

    expect(destination?.properties?.['type']?.enum).toContain('storefront_page');
    // `target` is the slug, never a database identity.
    expect(destination?.properties?.['target']?.description).toContain('slug');
  });

  /* ------------------------------------------------- what Angular must not do */

  test('Angular never prefixes the configured logo with an origin', () => {
    for (const file of BRANDING_SOURCES) {
      const code = executable(file);

      // Site-relative and same-origin by design. A base URL, an environment media root
      // or a hardcoded host would all break the "one build, any deployment" property -
      // and a mock serving same-origin assets would never notice.
      expect(code, `${file} builds no absolute media URL`).not.toMatch(/https?:\/\/[^'"`\s]*\$\{/);
      expect(code, `${file} reads no base URL for the logo`).not.toMatch(
        /store_logo[\s\S]{0,80}(baseUrl|origin|apiBase|environment\.)/,
      );
      // The same rule for the favicon, which is a second attachment under the same
      // contract rather than something derived from the logo.
      expect(code, `${file} reads no base URL for the favicon`).not.toMatch(
        /store_favicon[\s\S]{0,80}(baseUrl|origin|apiBase|environment\.)/,
      );
    }
  });

  test('both config endpoints publish the favicon, under one publication rule', () => {
    // A merchant's favicon has to reach a signed-out visitor - the sign-in page and an
    // anonymous `/pages/:slug` are tabs too - so it is on the public endpoint. And it
    // goes through the same `public_logo_url` allow-list as the logo, which is why `null`
    // is an ordinary value here and the client validates nothing.
    const authenticated = exampleData('yob_storefront.api.cms.get_config');
    const open = exampleData('yob_storefront.api.cms.get_public_config');

    expect(Object.keys(authenticated)).toContain('store_favicon');
    expect(Object.keys(open)).toContain('store_favicon');
    expect(operation('yob_storefront.api.cms.get_public_config', 'get').description).toContain(
      'store_favicon',
    );
  });

  test('one place in the application touches the document icon', () => {
    // The tab's icon is not page structure. A shell, a page or a route that set it would
    // be a second mechanism that could disagree with this one, and would be wrong on
    // whichever routes forgot to do it.
    const applier = executable('src/app/domains/content/state/store-favicon.ts');
    expect(applier).toContain('link[rel="icon"]');

    for (const file of [
      'src/app/shells/public/public-shell.ts',
      'src/app/shells/secure/secure-shell.ts',
      'src/app/shells/secure/parts/secure-header.ts',
      'src/app/app.ts',
      'src/app/app.routes.ts',
      'src/app/widgets/store-logo/store-logo.ts',
      'src/app/widgets/storefront-footer/storefront-footer.ts',
    ]) {
      expect(executable(file), `${file} does not set the favicon`).not.toContain('rel="icon"');
    }
  });

  test('the favicon falls back rather than being cleared', () => {
    const applier = executable('src/app/domains/content/state/store-favicon.ts');

    // An unconfigured store must still have an icon. The bundled href is read from the
    // document before anything is written, so the fallback cannot drift from index.html -
    // a second hardcoded 'favicon.ico' here would be exactly that drift.
    expect(applier).toContain('bundledHref');
    expect(applier).not.toContain("'favicon.ico'");
    // And the configured value is checked before it is used: `<link rel="icon">` reports
    // neither load nor error, so without the probe a 404 would silently become the tab.
    expect(applier).toContain('FAVICON_PROBE');
  });

  test('the anonymous route reads the public endpoint, the secure one does not', () => {
    const routes = executable('src/app/domains/content/public-page.routes.ts');
    const secureRoutes = executable('src/app/domains/content/page.routes.ts');
    const page = executable('src/app/domains/content/pages/storefront-page.ts');

    // The public route says so explicitly, in route data rather than in a query
    // parameter: a URL must never choose which authorization a page is read under.
    expect(routes).toContain("access: 'public'");
    expect(routes).not.toContain('queryParam');

    // The pre-existing authenticated route carries no access flag at all and therefore
    // gets the component's `customer` default - it cannot be turned public by omission.
    expect(secureRoutes).not.toContain('access');

    // And the component picks the endpoint from that flag.
    expect(page).toContain('getPublicPage');
    expect(page).toContain('getPage');
    expect(page).toMatch(/access === 'public'/);
  });

  test('the footer picks its menu endpoint by audience, never by route', () => {
    const footer = executable('src/app/widgets/storefront-footer/storefront-footer.ts');
    const api = executable('src/app/domains/content/data/cms.api.ts');

    // Both endpoints, chosen by the config store's audience - so the menu endpoint cannot
    // disagree with the config endpoint the key arrived from.
    expect(footer).toContain('getMenu');
    expect(footer).toContain('getPublicMenu');
    expect(footer).toContain('audience');
    expect(footer).toContain('footerMenuKey');

    // No RPC method name here, and no key of its own: the header's `main` is never
    // spelled in the footer, which is what keeps it out of `get_public_menu`.
    expect(footer).not.toContain('get_menu');
    expect(footer).not.toMatch(/'main'/);

    // One place names the RPC methods, and it names all six.
    for (const method of [
      'get_config',
      'get_public_config',
      'get_menu',
      'get_public_menu',
      'get_page',
      'get_public_page',
    ]) {
      expect(api).toContain(`'yob_storefront.api.cms.${method}'`);
    }
  });

  test('the config store asks the authenticated endpoint only for a session', () => {
    const store = executable('src/app/domains/content/state/store-config.store.ts');

    // The audience is derived from the session, and the authenticated call sits behind
    // it. A store that called `getConfig()` unconditionally would 403 on every public
    // page - and a mock that answered guests would hide it.
    expect(store).toContain('getPublicConfig');
    expect(store).toMatch(/audience === 'customer'[\s\S]{0,120}getConfig\(\)/);
    expect(store).toContain('isAuthenticated()');

    // One store, not two: the public shell and the authenticated shell read the same one.
    const logo = executable('src/app/widgets/store-logo/store-logo.ts');
    const footer = executable('src/app/widgets/storefront-footer/storefront-footer.ts');
    expect(logo).toContain('StoreConfigStore');
    expect(footer).toContain('StoreConfigStore');
    expect(logo).not.toContain('PublicStoreConfigStore');
    expect(footer).not.toContain('PublicStoreConfigStore');
  });

  test('Angular implements no file-security check of its own', () => {
    // The backend publishes a logo only when it can positively establish the attachment
    // is public, and applies that rule in BOTH config endpoints. A second rule here could
    // only disagree with the first - and would be the kind of check that looks like
    // defence while actually deciding, on the client, what is safe to show.
    for (const file of [...BRANDING_SOURCES, 'src/app/foundation/media/media-url.ts']) {
      const code = executable(file);

      for (const forbidden of ['/private/', 'is_private', 'isPrivate', 'allowlist', 'allowList']) {
        expect(code, `${file} does not re-check file privacy`).not.toContain(forbidden);
      }
      // Nor does it try to decide which origins or paths are acceptable.
      expect(code, `${file} does not validate the logo path`).not.toMatch(
        /store_logo[\s\S]{0,120}(startsWith|test\(|RegExp|match\()/,
      );
    }

    // What it does instead: the one normalisation every backend media path goes through,
    // which only turns a cleared attachment's empty string into a real absence.
    expect(executable('src/app/domains/content/state/store-config.store.ts')).toContain(
      'mediaUrl(',
    );
  });

  test('nothing asks the public menu endpoint for the header menu', () => {
    // `get_public_menu` authorises only the designated footer menu. The only caller is
    // the footer, and the only key it can pass is the configured one - so there is no
    // path by which `main` reaches that endpoint.
    for (const file of BRANDING_SOURCES) {
      const code = executable(file);
      expect(code, `${file} spells no menu key`).not.toMatch(/'main'/);
    }

    expect(executable('src/app/domains/content/state/menu.store.ts')).not.toContain(
      'getPublicMenu',
    );
  });

  test('the footer renders no children and does not touch the header store', () => {
    const footer = executable('src/app/widgets/storefront-footer/storefront-footer.ts');

    // `children` is ignored rather than asked for in a flattened shape, and the header's
    // own store is not reached into to make the footer work.
    expect(footer).not.toContain('children');
    expect(footer).not.toContain('MenuStore');
  });

  test('no legal slug is hardcoded anywhere in the application', () => {
    // Every Storefront Page uses one mechanism, so a merchant may add About Us, Contact
    // Us or Shipping Policy with no frontend change. A special case for Privacy or Terms
    // would quietly break that promise for every other page.
    for (const file of BRANDING_SOURCES) {
      const code = executable(file);
      expect(code, `${file} hardcodes no privacy slug`).not.toContain('privacy-policy');
      expect(code, `${file} hardcodes no terms slug`).not.toContain('terms-and-conditions');
    }
  });

  test('the route tree adds no root catch-all slug', () => {
    const routes = executable('src/app/app.routes.ts');

    // `/pages/:slug` only. A root `/:slug` would compete with products, categories,
    // account, orders and payment, and force a reserved-word list.
    expect(routes).not.toMatch(/path:\s*':slug'/);
    expect(routes).toContain("path: 'pages'");
    // The public entry is reachable only while signed out, so the authenticated reading
    // of the same URL survives.
    expect(routes).toContain('guestRouteMatch');
  });

  test('the retired legal-page configuration is gone from the contract', () => {
    // API 3.18.0 (Phase 36C) removed `default_terms_page` and `default_privacy_page` from
    // `YOB Store Settings` and from this response. They were links to Frappe `Web Page`
    // records that nothing resolved - a second, non-working mechanism beside the
    // Storefront Page a footer menu entry actually points at.
    const config = Object.keys(exampleData('yob_storefront.api.cms.get_config'));
    expect(config).not.toContain('default_terms_page');
    expect(config).not.toContain('default_privacy_page');

    // And nothing names either one any more - the contract type included, which is why
    // this no longer exempts it. A reintroduced field would read a key the wire has not
    // carried since 3.18.0.
    for (const file of BRANDING_SOURCES) {
      const code = executable(file);
      expect(code, `${file} does not name default_terms_page`).not.toContain('default_terms_page');
      expect(code, `${file} does not name default_privacy_page`).not.toContain(
        'default_privacy_page',
      );
    }
  });

  test('no legal page is served from application code', () => {
    // Phase 36C retired the hardcoded `/terms` placeholder. A merchant's terms page is an
    // ordinary Storefront Page reached through the footer menu, like About Us or Shipping
    // Policy, and a route or a redirect asserting the slug would be the same hardcoded
    // assumption in a different place.
    expect(executable('src/app/domains/content/content.routes.ts')).not.toContain('terms');
    expect(executable('src/app/app.routes.ts')).not.toContain('terms');

    const shell = executable('src/app/shells/public/public-shell.ts');
    expect(shell).not.toContain('terms');
    expect(shell).not.toContain('Terms');
  });

  test('the copyright is rendered as text, never as markup', () => {
    const footer = source('src/app/widgets/storefront-footer/storefront-footer.ts');

    // Whatever a merchant types in that field stays text. A grep is what holds this: a
    // fixture with harmless copy would pass against an `innerHTML` binding.
    expect(footer).toContain('{{ line }}');
    expect(footer).not.toContain('innerHTML');
    expect(footer).not.toContain('bypassSecurity');
  });

  test('the reference README agrees with the mirrored version', () => {
    const readme = source('reference/api/README.md');

    // The table went stale at 3.4.0 once while the JSON was synced correctly four times
    // over, so the row is asserted against the document rather than against a literal.
    expect(readme).toContain(`| \`openapi.json\` | **${REFERENCE.info.version}** |`);
    expect(readme).toContain('get_public_page');
    expect(readme).toContain('get_public_config');
    expect(readme).toContain('get_public_menu');
  });
});
