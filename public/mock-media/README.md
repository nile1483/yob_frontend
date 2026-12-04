# Mock media

Design/development content only. These are flat SVGs at deliberately different intrinsic
sizes - portrait, landscape, square, and one very large - used by the mock fixtures to
prove that a source image's dimensions cannot affect the layout around it.

They are **not** production assets and not fallbacks. The neutral no-image placeholder is
drawn inline by `design/media`, so nothing here ships to a buyer: `angular.json` adds this
directory to the asset list only for the `mock` configuration, the same structural
guarantee `fileReplacements` gives the mock API code.

Replacing them with real photography would defeat the point - a flat rectangle labelled
with its ratio makes a cropping or stretching bug obvious at a glance, where a photograph
would hide it.

`store-logo.svg` is the one exception to "a labelled rectangle": it stands in for a
merchant's configured **Store Logo**, so it is wide and short (4:1) like a real wordmark.
That shape is the test - a header that boxed it to a ratio of its own, or stretched it to
fill one, would be visibly wrong rather than subtly so. Its path is what the mock
`get_config` returns in `store_logo`, and `/mock-media/no-such-logo.svg` is deliberately
absent so a browser test can exercise the broken-image fallback.

`store-favicon.svg` stands in for the configured **Store Favicon** (Phase 37B), so it is
square and tiny like a real one - and an SVG rather than an `.ico` on purpose, because the
`type` attribute `index.html` ships is `image/x-icon`: a build that kept that hint while
pointing at these bytes would be telling the browser something untrue, and only a format
mismatch makes that visible. `/mock-media/no-such-favicon.png` is deliberately absent, for
the probe's failure branch - a `<link rel="icon">` reports neither load nor error, so that
path is the only way to test the fallback.
