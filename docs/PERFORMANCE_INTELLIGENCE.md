# Performance Intelligence — observed configuration and local lab data

The former random scores and frontend-only switches have been replaced by a
read-only view. Existing WordPress settings remain authoritative and are edited
only through their existing admin form.

## WordPress diagnostics

The versioned `GET /knokspack/v1/performance` endpoint requires the existing
`manage_options` capability and normal WordPress REST authentication. It uses
the existing performance diagnostics function, returns private/no-store
responses, and refuses reads when that diagnostics module is unavailable.
No PHP file contents, paths, URLs, API keys or arbitrary option values are
returned. The endpoint does not trigger cache purge, optimization, AI, or
external requests.

The snapshot distinguishes:

- configured cache, CDN, lazy-load and deferral flags from class loading;
- `WP_CACHE`, page-cache drop-in file presence and WordPress's external object
  cache signal; no one signal proves successful visitor cache hits;
- CDN URL presence (not connectivity) and media editor WebP capability;
- configured cache lifetime and non-recursive direct HTML file counts/sizes.
  The inventory reads at most 10,000 entries, refuses symlinks at the cache
  directory and its parent, and identifies interrupted/capped scans as lower
  bounds. Missing/inaccessible directories are unknown, not zero measurements.

The optimization review uses fixed, advisory checks, not model output.
A review item is not proof of a fault and never changes settings. Export
downloads only the bounded WordPress snapshot for internal operator review.

## Lab observations

Run Lighthouse separately and save its JSON result per requested device profile.
Import into the corresponding Desktop or Mobile card. Supported input is the
[Lighthouse Result Object](https://github.com/GoogleChrome/lighthouse/blob/main/docs/understanding-results.md):
`lighthouseVersion`, `fetchTime`, `configSettings.formFactor`,
`categories.performance.score` (0–1) and selected numeric audits.

Only the score, source type, profile, report timestamp/version and FCP, LCP,
TBT, CLS and Speed Index are retained. Millisecond and unitless values are
checked against their expected audit IDs and units; unmeasured audits show
"Not measured". Reports with fatal runtime errors, invalid category scores,
a different profile or unsupported format are refused. File size is capped at
10 MiB before reading and again in the parser. No upload, persistent storage,
network request, URL or screenshot display, raw audit detail, or automatic
Lighthouse execution. Import sources are unauthenticated and the tested page,
throttling, configuration, and provenance must be checked independently.
These are individual lab reports, not real-user field data or a Core Web Vitals
assessment. Clearing a card or navigating away discards its selected metrics.

## Validation and rollback

```sh
npm run test:performance
php tests/php/performance_snapshot.php
npm test -- --runInBand components/__tests__/PerformanceDashboardPage.test.tsx
npm run build
bash tests/wordpress/run.sh
```

The independent Node suite covers strict snapshot parsing, incomplete and
unavailable cache states, advisory checks, report profiles, actual zero vs
unknown, malformed/fatal reports, size bounds and data minimization. The
isolated PHP fixture checks actual temporary cache files and symlinks and the
entry cap. The disposable WordPress authenticated tests cover administrator
nonce, guest/subscriber/editor refusal, no-store and the bounded response.
They do not prove production performance; verify on authorized staging before
rollout. Revert the feature commit to roll back without a database migration.
