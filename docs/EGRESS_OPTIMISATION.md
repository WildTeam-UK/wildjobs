# Public data egress

## Vercel cost reductions · 8 December 2026

Employer vacancy history now uses the existing tagged public cache in 200-row pages per employer and UTC day. The six-hour refresh interval and committed-mutation invalidation apply. Each request still checks the exact rolling twelve-month boundary, future posting dates and live-job deadlines, so cached history cannot extend eligibility. Database failures are not cached. This closes a separate uncached query on every employer-profile visit.

Verified employer-logo payloads share the same public data tag. Successful versioned image URLs have one-day browser/CDN freshness instead of one hour. A branding URL change creates a different versioned image URL; removals or changes at the same source URL can remain in an existing browser/CDN entry for up to one day. Invalid requests, absent branding and transient failures remain uncached. No private page HTML is cached and no new cache service is added.

The synthetic production-server check includes 20 warm employer-profile visits in addition to the directory, guide, unchanged-import and invalidation checks. Unit tests cover pagination, employer isolation, mutation invalidation, rolling-window expiry and failed-query recovery.

## Behaviour

`lib/public-data-cache.ts` uses the existing Next.js Data Cache API with a six-hour fallback refresh interval. Keys include the Supabase public URL and deployment identity so a fixture, another database or a new deployment cannot reuse incompatible records. No additional service or dependency is required.

The cache contains only records read with the anonymous public client: job rows, historical guide samples, published guides and employer profiles, organisations, visible courses, career areas and role aliases. Authentication, saved-job state, preferences and staff reads are not shared between visitors. Guide approval and automation explicitly use `getFreshGuideJobs()` to validate current evidence.

Large collections are cached in 200-row pages instead of one growing item. Public job queries select only mapper fields, retaining source text needed for role matching. Both directory jobs and guide opportunity widgets recheck the closing deadline after loading cached rows. Guide market figures are calculated using the current time.

Imports invalidate after both success and partial failure. Source actions, course/logo edits, guide publication, role decisions and employer publication invalidate the same tag with immediate expiry. Idle automation does not invalidate. A cache-invalidation error is logged without retrying committed imports or AI work; scheduled revalidation remains available. Direct SQL changes outside the application rely on time-based revalidation. Next.js can retain stale data during a failed background refresh; expiry checks still remove jobs whose deadlines have passed.

## Runtime CPU

Anonymous job projections now reuse the same tagged, six-hour Data Cache in pages of 200. Keys contain the source rows and all public mapping catalogues; observation timestamps and closing-deadline checks remain outside the persistent cache. Private saved-job rows still use the uncached mapper. Salary parsing reuses two equivalent `Intl.NumberFormat` instances instead of constructing a formatter for each salary bound. A local 12,000-call comparison on 13 November 2026 produced identical salary objects and used 59 ms of CPU versus 302 ms before the change; this is a salary-parser measurement, not a forecast of whole-site savings.

The public employer-logo route verifies stored branding, safely converts images and does not cache transient failures. Its cache lifetime is documented above. It bypasses session-refresh Proxy work because it never reads or returns account state. Other routes retain their existing session checks.

A blocked-only source fetch or unchanged worker no longer evicts public data. Successful imports now compare canonical card values inside their database transaction; unchanged imports preserve cache entries, while withdrawals and merges still expire them. A failed or lost import response conservatively expires the cache. Invalidation is armed before a source import or pending-job enrichment can write, so even a lost response after a committed withdrawal still expires the cache. Guide publication retains its own invalidation. Source failures remain visible to staff and continue on the existing retry schedule.

## Verification

Run the normal checks:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
git diff --check
```

`tests/public-data.test.ts` covers deadline expiry within a cached snapshot, narrow projections, pagination, read failures, canonical ID lists and fresh approval evidence.

For a production-server check of the real Next.js cache:

```sh
node scripts/verify-public-egress.mjs
pnpm build
```

The script builds and starts the application against a synthetic Supabase HTTP server on ports 3111/3112. It checks 20 warm homepage visits and 10 warm guide visits, including live opportunity cards, with zero additional database reads. It also checks rejected unauthorised automation and cache invalidation after a successful and a failed automation run. It never contacts or writes to production. Rebuild normally afterward because Next.js inlines the synthetic public URL into the test build.

On 11 November 2026 all four production-server assertions passed. The 20 warm homepage visits and 10 warm guide visits each added zero database reads. The normal build was restored after the fixture run. These results prove reuse in the exercised paths; they do not predict the percentage reduction in total organisation egress.

## Measuring production impact

The 11 November 2026 investigation found 2.825 GB of WildJobs egress in the displayed 15 October–15 November cycle. This is a cumulative baseline, not a savings prediction. Compare daily PostgREST egress for this project after deployment, using complete days and allowing an hour for Supabase reporting to refresh. Compare request traffic and import activity alongside egress so a quiet day is not mistaken for a cache improvement.

Check repeated visits to the directory and a career guide, then verify an import or staff change appears promptly. Private responses remain uncached at the HTTP layer; `Cache-Control: private` is expected even while their public data reads use the Data Cache. Confirm production cache hits through Vercel observability and lower Supabase query counts, rather than inferring failure from a page-level CDN miss.

The organisation's combined Free allowance is 5 GB per billing cycle, approximately 167 MB/day over 30 days. Keep headroom for imports, backups and development reads. Existing usage cannot be reduced retroactively. These code changes require deployment before the billing graph can show their effect; no plan upgrade is part of this change.

## Background guide maintenance · 29 November 2026

The feed worker retains fresh advert evidence but no longer calls draft preparation and publication on every run. The authenticated `/api/automation/guides` worker runs hourly through the existing Supabase Cron/Vault integration. It receives a small durable fingerprint claim before loading any guide workspace. Relevant canonical job fields, current retained-evidence hashes, role mappings, researched families, catalogue code and UTC day changes trigger a check. Observation timestamps do not. Lease completion records only the inputs claimed, so updates arriving during a run remain pending. Failed runs release their lease without consuming changes; expired leases recover automatically.

Automatic publication uses one fresh job/evidence snapshot and loads only active draft/published revision content plus two evidence metadata fields. Archived revisions and large historical evidence JSON stay in the database. Staff review and explicit approval retain fresh, complete evidence access. Daily checks preserve rolling-window and research-age decisions even with no new jobs.

Public data now has a six-hour fallback revalidation interval. Committed content changes still invalidate immediately; closing deadlines remain checked per request. This reduces idle crawler-driven refreshes without delaying imported changes. The anonymous researched-family catalogue is bounded in 20-row pages and shares the public cache; private research excerpts are never selected for public rendering.

Read-only baseline for 28 November 10:00–29 November 10:00 UTC: 272 feed runs, all reporting zero changed jobs; 544 successful full revision reads; 42 retained revisions containing 2,794,325 JSON bytes (including archived evidence). This represents approximately 1.52 GB of repeated raw revision JSON per day, before wire compression and excluding all job/evidence reads. It is an estimate of payload content, not exact billed bytes. The one-hour pre-release baseline at 10:00–11:00 UTC had 17 feed claims, 34 full revision reads, 204 evidence reads and 399 job reads.

Compare complete pre/post windows in Supabase edge logs, normalized by feed-run counts. Confirm unchanged feed runs add no guide revision/history/evidence reads, and hourly unchanged guide checks return `unchanged` without a workspace load. Query-byte estimates and query counts are evidence of the reduction; only later complete-day usage figures establish whether combined WildJobs/WildNews traffic fits the organisation's allowance. This change cannot remove already billed egress or promise cancellation of an existing enforcement deadline.

The importer also reuses the anonymous, paged organisation/logo cache, rather than downloading its approximately 424 KB of logo values on every run. Course matching notes and sector descriptions are fetched fresh only when enrichment has pending jobs. Staff notes remain outside the shared public cache.

The first post-release window (29 November 11:45–30 November 09:30 UTC, 21.75 hours) recorded 274 feed claims, zero full revision-table reads, five narrow automatic revision reads and 39 evidence-page reads. The prior 24-hour baseline had 544 full revision reads and 3,261 evidence-page reads. Request counts are normalized by time when comparing rates. Dashboard cumulative totals rose from 12.129 to 12.258 GB for WildJobs and from 13.458 to 13.675 GB for the organisation; these increments include transition/deployment traffic and are not an isolated steady-state billing test. The grace-period warning remained after expiry on 30 November.

The six-hour public-cache fallback further reduces routine crawler reads. All application content mutations still invalidate immediately, staff/approval reads stay fresh, and closing deadlines are rechecked per request. Direct SQL writes outside the application's invalidation paths may take up to six hours to appear publicly.
