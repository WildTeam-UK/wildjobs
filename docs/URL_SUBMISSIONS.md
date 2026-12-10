# Public URL submissions

Approved on 1 December 2026: replace `/for-employers` with a free, worldwide contribution page accepting only public URLs, organisation names and contact emails. Accept individual adverts, job feeds and recruitment pages without asking visitors to classify them. There is no account requirement or facility to write/host adverts. The publication target is **eligible jobs within 72 hours**, with contact for issues. A connected source may have no current vacancies.

## Processing and review

`POST /api/job-submissions` validates bounded form data, same-origin requests and a honeypot, then saves to private `job_url_submissions`. Database-atomic limits allow ten distinct links per hour per email or daily HMAC network identifier, and 300 total per hour. Duplicate submissions by the same email and normalised URL within a day reuse their record. A later explicit opt-in can be recorded without resubmitting the job.

Supabase Cron invokes `/api/automation/submissions` every five minutes **only when due work exists**, authenticated with the existing Vault automation secret. Each call claims one bounded source check with a five-minute lease; expired claims are recoverable. Existing source readers, public-URL/DNS protections and crawl restrictions apply. A stale check cannot attach or overwrite the result of a later claim. A complete check or verified adaptive discovery checkpoint can automatically accept a new source into the existing minute-based importer. Readable adverts do not require a second staff approval. Unreadable, unsupported or ambiguous URLs remain `needs_review` with a reason.

`accept_checked_job_submission` is service-only and accepts only the same source revision and verified check recorded within ten minutes. Staff pauses, source removals, stale leases and existing unapproved sources are preserved. Acceptance records an automatic audit event and source preference; the existing importer owns job ingestion and enrichment. Acceptance means queued for import, not proof that a listing is already public. Verified partial batches preserve prior listings until the whole discovery finishes. Genuine recruitment pages without current verifiable adverts can stay connected and be checked automatically. See [adaptive recruitment imports](ADAPTIVE_IMPORTS.md) for checkpoint, rendering and evidence rules.

Administrators use `/admin/submissions` to check, retry, approve or decline exceptions. The view includes a preview, source import status, contact email and 72-hour overdue indicator, with pagination and separate pending/resolved views. Administrator authorization is enforced in every staff mutation. Manual approval requires confirmation of the original advert, organisation and source access/reuse conditions. Existing source checks must still be valid. Declining a suggestion does not remove an existing source.

Automatic detection handles individual HTML/structured adverts before following board links, including Jobtrain application links. Careers hubs can discover Jobtrain boards, whose public widget is paginated completely. WWF China's public listing endpoint and full vacancy pages are read without executing JavaScript. Inline Planet Patrol adverts are scoped to their individual sections. Migrated Occupop application URLs use Cezanne's public job-detail query, selecting advert fields only. Its gateway's missing-robots exception is restricted to the exact HTTPS host/path, HTTP 400, JSON content type and one known missing-query `BAD_REQUEST` response. It permits only `/graphql`; other hosts, paths, errors, access challenges and exclusions remain blocked.

Approved submission sources have preference in canonical advert selection. Only successfully imported source occurrences participate. Existing duplicate matching, job identities, saved jobs and fallback sources remain intact. If a submitted source is removed, another occurrence can supply the same card. Later source import errors reopen its approved submissions for attention instead of hiding them in the resolved inbox.

Unfamiliar pages can save an unverified discovery checkpoint privately on the submission and resume it in later leased checks. Up to twelve bounded checks can establish the source evidence before staff review is required. Temporary provider, network and interrupted-handoff errors retry after fifteen minutes. Access denials and unresolved evidence remain review cases. Retry resets the checkpoint and attempt budget.

An import-generated review hold clears only after an actual complete, healthy import of the enabled submission source. A read-only diagnostic check cannot clear it. Deliberate staff holds and paused sources remain unchanged. Optional AI enrichment failures use a hash-bound fifteen-minute backoff; verified source excerpts already qualify for publication independently of AI completion.

Administrators contact submitters through their normal email tools when necessary. This feature does not automatically send email or campaigns.

## Brevo opt-in (activation deferred by the user)

The optional checkbox starts unchecked: “Email me WildTeam updates about conservation jobs and careers.” Only explicit opt-ins enter the private subscription outbox. URL submission succeeds independently of Brevo. Brevo remains authoritative for marketing membership and unsubscribe preferences; existing global/list unsubscribes are never cleared. Provider failures have bounded timeouts, safe errors and durable retries. Repeated updates do not replace the original consent on existing list members.

Before activating syncing:

1. Create or identify the **WildJob Submissions** list in the existing WildTeam Brevo account.
2. Create these contact attributes as text fields: `WILDJOBS_CONSENT_AT`, `WILDJOBS_CONSENT_VERSION`, `WILDJOBS_CONSENT_TEXT`, `WILDJOBS_CONSENT_SOURCE`. They hold consent time, wording version/text and page URL. Do not include the submitted job URL or operational contact history.
3. Set server-only `BREVO_API_KEY` and `BREVO_SUBMISSIONS_LIST_ID` on the WildJobs production project. Never use public variables or commit real values. Redeploy, then use **Check next submission** or wait for the scheduled attempt. Verify list membership and consent attributes with a controlled opt-in.

Until both variables are configured, opted-in contacts stay pending and the admin inbox explains the missing setup. This is a deliberate deferred integration, not a requirement for accepting job links. No marketing campaigns are created or sent.

## Privacy and release

Contact emails, rate identifiers, checks and consent outbox records have RLS and no anonymous/authenticated client grants; only trusted server operations can access them. Personal details are never placed in redirects, analytics or logs. Daily database retention clears network hashes after one day and contact emails 90 days after resolution. Brevo retains subscribed contacts under its existing unsubscribe/privacy lifecycle. Unresolved submissions retain contact details for follow-up.

Apply the additive migration with the existing importer intact, then release the application. The new cron can be paused independently, and current feeds, jobs and staff access remain available during rollout. Validate public receipt, private-data denial, checks, approval, duplicate preference, fallback, later errors, empty careers pages and opt-in isolation. Automated request, worker and embedded-database tests cover these contracts; repository CI additionally applies the full migration history to disposable Postgres.
