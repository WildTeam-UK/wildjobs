# Adaptive recruitment imports

The approved URL-only contribution flow accepts unfamiliar public advert, feed and recruitment-page layouts. Existing feed/platform readers remain the efficient first route. Unrecognised or incomplete HTML falls back to bounded discovery with source evidence. Access challenges, robots exclusions, reuse holds and staff pauses are preserved.

## Discovery and evidence

The reader gives the model numbered source blocks and actual links. The model can select those links and propose adverts with source ranges, exact title/work evidence and evidence for optional facts. It cannot invent a navigation URL or execute code. Server validation checks those references and quotes. Dates must match the printed date; missing posting years are not supplied. Participation charges are distinct from compensation, and their verified wording survives enrichment into the public summary.

A Linux Chromium fallback handles JavaScript, explicit public vacancy searches and bounded Next/Load more controls. It runs without account cookies or application credentials. Its short-lived anonymous session can retain public response cookies and follow redirects, with original CORS headers. All HTTP responses pass through the existing public-URL validation, DNS pinning, crawl-policy, request-count, time and response-size limits. A nonfunctional loopback proxy prevents Chromium making its own direct requests. Only observed read-only job searches and query-only GraphQL POST requests are allowed; application forms, payments, account actions and analytics are blocked. Pages and scripts remain untrusted.

Browser resources allow at most 25 MB compressed and 40 MB decompressed per response, with an 80 MB total rendering budget, so normal large public portal bundles can load without unbounded downloads. Direct WebRTC UDP is disabled. A missing or unavailable robots endpoint (400, 404, 405 or 410) is distinguished from an explicit denial, following [RFC 9309 section 2.3.1.3](https://www.rfc-editor.org/rfc/rfc9309.html#section-2.3.1.3). Authentication failures, forbidden access, rate limits, explicit exclusions and server failures remain blocking. An actual vacancy/API response with HTTP 400 still fails.

Validated source entry points, rendering requirements and selector hints are remembered in the private check result. Every new refresh verifies the current content; remembered settings do not bypass evidence checks. A changed entry point can return to the original submitted page for rediscovery.

## Progress and publication

Private source checks contain a versioned checkpoint: pending links, visited pages, observed job IDs, learned hints and specific issues. Source revision checks prevent stale work overriding staff changes. The existing leased cron worker resumes the checkpoint in bounded batches. The initial submission check verifies the source; ingestion starts its own checkpoint so checked-but-not-imported jobs cannot be skipped.

Verified batches may add or update individual jobs before a board is complete. An incomplete batch retains all previously present occurrences. Only a completed discovery may withdraw occurrences not observed in that cycle. A failed advert remains an explicit issue while other verified adverts can publish. A complete empty result still requires the existing second spaced observation before withdrawing a previously nonempty source.

A genuine recruitment page with a conditional vacancy message can stay connected in watching mode. It is rechecked automatically but cannot withdraw existing jobs without stronger evidence. This differs from an explicit, verified statement that no vacancies are currently available.

When a listing reports an opportunity count, discovery must account for that many distinct entries before calling the snapshot complete. Source-backed closed adverts and non-job entries such as talent pools are recorded as exclusions. This guards against treating a recent-vacancies preview as the full board. Unresolved JavaScript template links are ignored, and private rendering warnings identify failed resources without query strings or request credentials. Empty-state text on an interactive search page must be rendered and checked after the public search. Stable numeric detail links are followed even when their labels only say “More info”.

The production source-check endpoint is authenticated with the existing automation secret and read-only. It runs the same deployed reader for diagnostics without changing settings, importing jobs or undoing a pause. Secrets are never returned in its output.

## Verification

Regression coverage includes unknown external recruitment hosts, unusual role titles, source-range evidence, invented links/titles/dates, individual failures, rendered pagination, explicit empty boards, course rejection, participation fees, partial import preservation, complete-snapshot withdrawal and stale source revisions.

The live acceptance set is chosen independently of parser implementation. New employer domains must not be added as special cases to pass it. Each successful publication requires database ingestion and a public browser check of the actual listing and application URL. The existing-source audit includes working, broken and deliberately paused sources. Technical success does not itself release a deliberate reuse or access hold.
