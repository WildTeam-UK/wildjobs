# Adaptive recruitment imports

The approved URL-only contribution flow accepts unfamiliar public advert, feed and recruitment-page layouts. Existing feed/platform readers remain the efficient first route. Unrecognised or incomplete HTML falls back to bounded discovery with source evidence. Access challenges, robots exclusions, reuse holds and staff pauses are preserved.

## Discovery and evidence

The reader gives the model numbered source blocks and actual links. The model can select those links and propose adverts with source ranges, exact title/work evidence and evidence for optional facts. It cannot invent a navigation URL or execute code. Server validation checks those references and quotes. Dates must match the printed date; missing posting years are not supplied. Participation charges are distinct from compensation, and their verified wording survives enrichment into the public summary.

A Linux Chromium fallback handles JavaScript, explicit public vacancy searches and bounded Next/Load more controls. It runs without account cookies or application credentials. Its short-lived anonymous session can retain public response cookies and follow redirects, with original CORS headers. All HTTP responses pass through the existing public-URL validation, DNS pinning, crawl-policy, request-count, time and response-size limits. A nonfunctional loopback proxy prevents Chromium making its own direct requests. Only observed read-only job searches and query-only GraphQL POST requests are allowed; application forms, payments, account actions and analytics are blocked. Pages and scripts remain untrusted.

Browser resources allow at most 25 MB compressed and 40 MB decompressed per response, with an 80 MB total rendering budget, so normal large public portal bundles can load without unbounded downloads. Direct WebRTC UDP is disabled. A missing or unavailable robots endpoint (400, 404, 405 or 410) is distinguished from an explicit denial, following [RFC 9309 section 2.3.1.3](https://www.rfc-editor.org/rfc/rfc9309.html#section-2.3.1.3). Authentication failures, forbidden access, rate limits, explicit exclusions and server failures remain blocking. An actual vacancy/API response with HTTP 400 still fails.

Validated source entry points, rendering requirements and selector hints are remembered in the private check result. Every new refresh verifies the current content; remembered settings do not bypass evidence checks. A changed entry point can return to the original submitted page for rediscovery.

Actual linked RSS/Atom feeds use the existing feed parser without model interpretation. Recent-item feed windows do not replace a larger recruitment board's coverage evidence. Browser pagination recognises labelled and arrow links as well as buttons, with at most 100 bounded replays and a 75-second browser limit. Public listing actions in an observed AJAX query are subject to the same read-only request checks. Private, protocol, documentation and reserved IP ranges remain blocked; public ranges such as 192.0.77.0/24 are distinguished using the [IANA special-purpose registry](https://www.iana.org/assignments/iana-ipv4-special-registry/).

## Progress and publication

Private source checks contain a versioned checkpoint: pending links, visited pages, observed job IDs, learned hints and specific issues. Source revision checks prevent stale work overriding staff changes. The existing leased cron worker resumes the checkpoint in bounded batches. The initial submission check verifies the source; ingestion starts its own checkpoint so checked-but-not-imported jobs cannot be skipped.

Verified batches may add or update individual jobs before a board is complete. An incomplete batch retains all previously present occurrences. Only a completed vacancy-board snapshot may withdraw occurrences not observed in that cycle. RSS and Atom feeds are rolling windows, so older unexpired adverts remain even when absent from a later feed window. Adaptive discovery that encounters a feed carries the same rolling coverage. Source deadlines or the existing 30-day fallback still expire retained jobs. A failed advert remains an explicit issue while other verified adverts can publish. A complete empty board still requires the existing second spaced observation before withdrawing a previously nonempty source.

Undated jobs expire thirty days after their most recent verified observation in an incoming source batch, or their posting date if later. Retained items from an older rolling window keep their previous observation timestamp, so replaying cached entries cannot renew them. An explicit closing date always takes precedence. Public queries, saved-job eligibility, counts and enrichment use the same lifetime.

Feed imports refresh incoming jobs and previously present jobs that may have been withdrawn. Already absent source history is not rewritten on every run, keeping growing feeds within the database request timeout while preserving fallback sources and saved-job identities.

Slow resumable crawls still enrich a small batch of four verified jobs when the route has sufficient time remaining. Faster runs retain the existing batch of twenty. Verified source excerpts can already publish before enrichment. A failed enrichment batch is deferred for fifteen minutes against its exact IDs and content hashes, allowing other batches to progress without a busy retry loop.

Inline adverts can share an explicit application period printed before the first role. Ordinal spacing and printed time zones are normalised without inventing dates. A linked document whose title matches an already complete inline advert is optional reading, rather than a second mandatory advert. Undated standalone documents still require current-vacancy evidence.

Public adverts blocked by an access challenge remain staff-review cases. After directly verifying the original advert, staff can use the existing reviewed manual URL source, retaining the original application link, accurate compensation and deadline. This does not bypass automated crawl or access protections.

A genuine recruitment page with a conditional vacancy message can stay connected in watching mode. It is rechecked automatically but cannot withdraw existing jobs without stronger evidence. This differs from an explicit, verified statement that no vacancies are currently available.

When a listing reports an opportunity count, discovery must account for that many distinct entries before calling the snapshot complete. Source-backed closed adverts and non-job entries such as talent pools are recorded as exclusions. This guards against treating a recent-vacancies preview as the full board. Unresolved JavaScript template links are ignored, and private rendering warnings identify failed resources without query strings or request credentials. Empty-state text on an interactive search page must be rendered and checked after the public search. Stable numeric detail links are followed even when their labels only say “More info”.

The production source-check endpoint is authenticated with the existing automation secret and read-only. It runs the same deployed reader for diagnostics without changing settings, importing jobs or undoing a pause. Secrets are never returned in its output.

## Verification

Regression coverage includes unknown external recruitment hosts, unusual role titles, source-range evidence, invented links/titles/dates, individual failures, rendered pagination, explicit empty boards, course rejection, participation fees, partial import preservation, complete-snapshot withdrawal and stale source revisions.

The live acceptance set is chosen independently of parser implementation. New employer domains must not be added as special cases to pass it. Each successful publication requires database ingestion and a public browser check of the actual listing and application URL. The existing-source audit includes working, broken and deliberately paused sources. Technical success does not itself release a deliberate reuse or access hold.

The [7 December production verification report](./IMPORT_VERIFICATION_2026-12-07.md) records all 81 existing sources, unfamiliar-site results, public publication evidence and outstanding review cases.
