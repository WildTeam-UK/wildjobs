import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, expect, it } from "vitest";
import { postingCard } from "../lib/source-posting";

const db = new PGlite();
const migration = (name: string) =>
  readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
beforeAll(async () => {
  await db.exec(
    "create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema private;create table auth.users(id uuid primary key);create table public.employers(name text,logo_url text);",
  );
  const base = await migration("20261101135945_create_feed_directory");
  await db.exec(base.split("create table public.directory_saved_jobs")[0]);
  await db.exec(
    "create table public.directory_saved_jobs(user_id uuid,job_id bigint,saved_at timestamptz default now(),primary key(user_id,job_id));alter table public.directory_jobs add column closes_at timestamptz;",
  );
  await db.exec(await migration("20261101224153_self_service_directory_sources"));
  await db.exec(await migration("20261101225639_duplicate_advert_location_matching"));
  await db.exec(await migration("20261110095239_career_page_sources"));
  await db.exec(await migration("20261110132906_job_attributes_and_automation"));
  await db.exec(await migration("20261201123713_public_url_submissions"));
  await db.exec(await migration("20261207103250_automatically_accept_checked_submissions"));
  await db.exec(await migration("20261207110247_adaptive_recruitment_discovery"));
  await db.exec(await migration("20261207123100_match_dated_recruitment_submissions"));
  await db.exec(await migration("20261207132000_canonical_employer_aliases"));
  await db.exec(await migration("20261207134000_preserve_rolling_feed_listings"));
  await db.exec(await migration("20261207135500_preserve_numbered_advert_identity"));
  await db.exec(
    "create function auth.uid() returns uuid language sql as $$ select null::uuid $$; create policy saved_insert on public.directory_saved_jobs for insert to authenticated with check(true);",
  );
  await db.exec(await migration("20261210132207_resilient_submission_publication"));
  await db.exec(await migration("20261210143723_bound_import_refresh_work"));
  // Baseline grants normally follow the directory tables in the original full migration.
  await db.exec(
    "grant all on public.directory_jobs,public.directory_organisations,public.directory_settings,public.directory_runs,public.directory_saved_jobs to service_role;grant usage,select on all sequences in schema public to service_role;",
  );
}, 30000);
afterAll(async () => {
  await db.close();
});

it("refreshes current and newly withdrawn jobs without rewriting absent source history", async () => {
  const source = await saved("bounded-history");
  await enable(source);
  const first = postingCard({
    url: "https://history.example.org/first",
    title: "Historic woodland ranger",
    organisation: "History Trust",
    description: "Restore woodland habitats and monitor protected species across the reserve.",
  });
  const second = postingCard({
    url: "https://history.example.org/second",
    title: "Current marine ranger",
    organisation: "History Trust",
    description: "Monitor coastal wildlife and coordinate marine habitat conservation projects.",
  });
  const url = (
    await db.query<{ feed_url: string }>("select feed_url from public.directory_sources where id=$1", [
      source,
    ])
  ).rows[0].feed_url;
  const apply = (items: unknown[]) =>
    db.query("select public.import_directory_feed($1,$2,$3)", [source, url, JSON.stringify(items)]);
  await apply([first]);
  await apply([second]);
  const rows = (
    await db.query<{ id: number; title: string; is_active: boolean }>(
      "select id,title,is_active from public.directory_jobs where organisation_name='History Trust' order by id",
    )
  ).rows;
  expect(rows.map((r) => r.is_active)).toEqual([false, true]);
  await db.exec(
    "create table private.refresh_audit(job_id bigint); create function private.audit_refresh() returns trigger language plpgsql as $$ begin insert into private.refresh_audit values(new.id); return new; end $$; create trigger audit_bounded_refresh after update on public.directory_jobs for each row execute function private.audit_refresh();",
  );
  try {
    await apply([second]);
    expect(
      (await db.query("select count(*)::int n from private.refresh_audit where job_id=$1", [rows[0].id]))
        .rows[0],
    ).toEqual({ n: 0 });
    await apply([]);
    expect(
      (await db.query("select is_active from public.directory_jobs where id=$1", [rows[1].id])).rows[0],
    ).toEqual({ is_active: false });
  } finally {
    await db.exec(
      "drop trigger audit_bounded_refresh on public.directory_jobs; drop function private.audit_refresh(); drop table private.refresh_audit;",
    );
  }
});

it("checkpoints unverified submissions privately and only claims due retries", async () => {
  const id = await receive("https://resumable.example.org/jobs", "resume@example.org", false, "e".repeat(64));
  await db.query(
    "update public.job_url_submissions set check_result=$2,next_check_at=now()+interval '15 minutes' where id=$1",
    [
      id,
      JSON.stringify({
        adaptive: {
          version: 1,
          verified: false,
          queue: [{ url: "https://resumable.example.org/jobs", render: true }],
        },
      }),
    ],
  );
  expect((await db.query("select public.claim_job_url_submission($1) claimed", [id])).rows[0]).toEqual({
    claimed: null,
  });
  await db.query(
    "update public.job_url_submissions set next_check_at=now()-interval '1 second' where id=$1",
    [id],
  );
  const row = (
    await db.query<{
      claimed: { check_attempts: number; check_result: { adaptive: { verified: boolean } } };
    }>("select public.claim_job_url_submission($1) claimed", [id])
  ).rows[0].claimed;
  expect(row.check_attempts).toBe(1);
  expect(row.check_result.adaptive.verified).toBe(false);
});

it("resolves only automatically generated holds after a healthy import, not a read-only check", async () => {
  const { id, source, checkedAt } = await checkedSubmission("healing-source");
  const healing = {
    ...card,
    feed_id: "healing-role",
    feed_hash: "healing-hash",
    title: "Healing wetland ranger",
    source_url: "https://healing.example.org/role",
    canonical_url: "https://healing.example.org/role",
  };
  await db.query("select public.accept_checked_job_submission($1,$2,1,$3,true)", [id, source, checkedAt]);
  await imported(source, 2, [healing]);
  await db.query(
    "update public.directory_sources set last_error='Temporary extraction failure',last_feed_at=now()-interval '1 hour' where id=$1",
    [source],
  );
  expect((await db.query("select status from public.job_url_submissions where id=$1", [id])).rows[0]).toEqual(
    { status: "needs_review" },
  );
  await db.query('select public.record_directory_source_check($1,2,\'{"complete":true,"count":1}\')', [
    source,
  ]);
  expect((await db.query("select status from public.job_url_submissions where id=$1", [id])).rows[0]).toEqual(
    { status: "needs_review" },
  );
  await imported(source, 2, [healing]);
  expect(
    (await db.query("select status,issue from public.job_url_submissions where id=$1", [id])).rows[0],
  ).toEqual({ status: "approved", issue: null });
});

it("retains real source observations through cached imports without refreshing a rolled-off advert", async () => {
  const source = await saved("observed-source");
  await enable(source);
  const first = postingCard({
    url: "https://observed.example.org/old",
    title: "Old but open ranger",
    organisation: "Observed Trust",
    description:
      "Lead habitat restoration and coordinate conservation volunteers across several nature reserves.",
    postedAt: "2026-01-01",
  });
  await imported(source, 2, [first], { complete: true, kind: "rss", count: 1 });
  const id = (
    await db.query<{ id: number }>("select job_id id from public.directory_source_jobs where source_id=$1", [
      source,
    ])
  ).rows[0].id;
  expect(
    (
      await db.query(
        "select source_observed_at>now()-interval '1 minute' observed from public.directory_jobs where id=$1",
        [id],
      )
    ).rows[0],
  ).toEqual({ observed: true });
  await db.query(
    "update public.directory_source_jobs set payload=payload||jsonb_build_object('source_observed_at',now()-interval '1 day') where job_id=$1",
    [id],
  );
  await imported(source, 2, [first], { complete: true, kind: "rss", count: 1 });
  expect(
    (
      await db.query(
        "select source_observed_at>now()-interval '1 minute' observed from public.directory_jobs where id=$1",
        [id],
      )
    ).rows[0],
  ).toEqual({ observed: true });
  await db.query(
    "update public.directory_source_jobs set payload=payload||jsonb_build_object('source_observed_at',now()-interval '31 days') where job_id=$1",
    [id],
  );
  const second = {
    ...first,
    feed_id: "new-observed-role",
    feed_hash: "new-observed-hash",
    title: "New wetland scientist",
    source_url: "https://observed.example.org/new",
    canonical_url: "https://observed.example.org/new",
    posted_at: new Date().toISOString(),
  };
  await imported(source, 2, [second], { complete: true, kind: "rss", count: 1 });
  expect(
    (
      await db.query(
        "select is_present from public.directory_source_jobs where source_id=$1 and external_id=$2",
        [source, first.feed_id],
      )
    ).rows[0],
  ).toEqual({ is_present: false });
});

it("backs off only the failing enrichment hashes and does not expose the retry RPC publicly", async () => {
  const source = await saved("enrichment-backoff");
  await enable(source);
  await imported(source, 2, [
    {
      ...card,
      feed_id: "backoff-role",
      feed_hash: "backoff-hash",
      title: "Backoff wetland ranger",
      source_url: "https://backoff.example.org/role",
      canonical_url: "https://backoff.example.org/role",
    },
  ]);
  const job = (
    await db.query<{ id: number; feed_hash: string }>(
      "select j.id,j.feed_hash from public.directory_jobs j join public.directory_source_jobs l on l.job_id=j.id where l.source_id=$1",
      [source],
    )
  ).rows[0];
  expect(
    (
      await db.query("select public.defer_directory_enrichment($1) n", [
        JSON.stringify([{ id: job.id, feed_hash: "stale" }]),
      ])
    ).rows[0],
  ).toEqual({ n: 0 });
  expect(
    (await db.query("select public.defer_directory_enrichment($1) n", [JSON.stringify([job])])).rows[0],
  ).toEqual({ n: 1 });
  expect(
    (
      await db.query(
        "select (payload->>'enrichment_retry_at')::timestamptz>now() deferred from public.directory_source_jobs where source_id=$1",
        [source],
      )
    ).rows[0],
  ).toEqual({ deferred: true });
  expect(
    (
      await db.query(
        "select has_function_privilege('anon','public.defer_directory_enrichment(jsonb)','EXECUTE') anon,has_function_privilege('authenticated','public.defer_directory_enrichment(jsonb)','EXECUTE') authenticated",
      )
    ).rows[0],
  ).toEqual({ anon: false, authenticated: false });
});

async function receive(
  url: string,
  email = "submitter@example.org",
  subscribe = false,
  key = "a".repeat(64),
) {
  const result = await db.query<{ id: number }>(
    "select public.receive_job_url_submission($1,$1,'Community Trust',$2,$3,$4) id",
    [url, email, key, subscribe],
  );
  return result.rows[0].id;
}
async function checkedSubmission(name: string) {
  const id = await receive(`https://${name}.example.org/jobs`, `${name}@example.org`, false, "d".repeat(64));
  const claim = (
    await db.query<{ s: { lease_token: string } }>("select public.claim_job_url_submission($1) s", [id])
  ).rows[0].s;
  const checkedAt = new Date().toISOString();
  const source = (
    await db.query<{ id: number }>("select public.attach_job_url_submission($1,$2,$3,$4) id", [
      id,
      claim.lease_token,
      JSON.stringify({ complete: true, count: 1, checkedAt }),
      JSON.stringify({ kind: "auto", intervalHours: 12 }),
    ])
  ).rows[0].id;
  return { id, source, checkedAt };
}
it("automatically accepts only the same freshly checked source revision and keeps the RPC private", async () => {
  const { id, source, checkedAt } = await checkedSubmission("automatic-source");
  const accept = (revision: number, checked = checkedAt) =>
    db.query<{ accepted: boolean }>(
      "select public.accept_checked_job_submission($1,$2,$3,$4,true) accepted",
      [id, source, revision, checked],
    );
  expect((await accept(2)).rows[0].accepted).toBe(false);
  expect((await accept(1, "stale-check")).rows[0].accepted).toBe(false);
  expect((await accept(1)).rows[0].accepted).toBe(true);
  expect(
    (
      await db.query(
        "select s.status,d.enabled,d.configuration_revision from public.job_url_submissions s join public.directory_sources d on d.id=s.source_id where s.id=$1",
        [id],
      )
    ).rows[0],
  ).toEqual({ status: "approved", enabled: true, configuration_revision: 2 });
  expect(
    (
      await db.query(
        "select has_function_privilege('anon','public.accept_checked_job_submission(bigint,bigint,integer,text,boolean)','EXECUTE') anon,has_function_privilege('authenticated','public.accept_checked_job_submission(bigint,bigint,integer,text,boolean)','EXECUTE') authenticated",
      )
    ).rows[0],
  ).toEqual({ anon: false, authenticated: false });
});
it("never automatically resumes a staff-paused or previously unapproved existing source", async () => {
  const { id, source, checkedAt } = await checkedSubmission("paused-submission");
  expect(
    (
      await db.query<{ accepted: boolean }>(
        "select public.accept_checked_job_submission($1,$2,1,$3,false) accepted",
        [id, source, checkedAt],
      )
    ).rows[0].accepted,
  ).toBe(false);
  await db.query("select public.change_directory_source($1,'pause')", [source]);
  expect(
    (
      await db.query<{ accepted: boolean }>(
        "select public.accept_checked_job_submission($1,$2,2,$3,true) accepted",
        [id, source, checkedAt],
      )
    ).rows[0].accepted,
  ).toBe(false);
  expect(
    (await db.query("select enabled from public.directory_sources where id=$1", [source])).rows[0],
  ).toEqual({ enabled: false });
});
it("keeps public intake, review, subscription data and worker claims private", async () => {
  const result = await db.query(
    "select relrowsecurity rls,has_table_privilege('anon','public.job_url_submissions','SELECT') readable,has_table_privilege('authenticated','public.job_url_submissions','INSERT') writable,has_function_privilege('anon','public.receive_job_url_submission(text,text,text,text,text,boolean)','EXECUTE') callable from pg_class where oid='public.job_url_submissions'::regclass",
  );
  expect(result.rows[0]).toEqual({ rls: true, readable: false, writable: false, callable: false });
});
it("receives a URL idempotently, records explicit consent, and leases checks against races", async () => {
  const id = await receive("https://community.example.org/jobs/one");
  expect(await receive("https://community.example.org/jobs/one")).toBe(id);
  expect(
    (
      await db.query("select subscribe,brevo_status,consent_at from public.job_url_submissions where id=$1", [
        id,
      ])
    ).rows[0],
  ).toEqual({ subscribe: false, brevo_status: "not_requested", consent_at: null });
  await receive("https://community.example.org/jobs/one", "submitter@example.org", true);
  const consent = (
    await db.query(
      "select subscribe,brevo_status,consent_version from public.job_url_submissions where id=$1",
      [id],
    )
  ).rows[0];
  expect(consent).toEqual({
    subscribe: true,
    brevo_status: "pending",
    consent_version: "wildjobs-jobs-email-v1",
  });
  const first = (
    await db.query<{ s: { lease_token: string } }>("select public.claim_job_url_submission($1) s", [id])
  ).rows[0].s;
  expect(first.lease_token).toBeTruthy();
  expect(
    (await db.query<{ s: null }>("select public.claim_job_url_submission($1) s", [id])).rows[0].s,
  ).toBeNull();
  await db.query("update public.job_url_submissions set lease_until=now()-interval '1 minute' where id=$1", [
    id,
  ]);
  const second = (
    await db.query<{ s: { lease_token: string } }>("select public.claim_job_url_submission($1) s", [id])
  ).rows[0].s;
  expect(second.lease_token).not.toBe(first.lease_token);
  expect(
    (
      await db.query<{ source: null }>(
        'select public.attach_job_url_submission($1,$2,\'{"complete":true,"count":0}\',\'{"kind":"auto","intervalHours":12}\') source',
        [id, first.lease_token],
      )
    ).rows[0].source,
  ).toBeNull();
});
it("holds checked sources paused until approval and preserves preferred-job IDs and fallback adverts", async () => {
  const original = await saved("community-original");
  await enable(original);
  const posting = postingCard({
    url: "https://board.example.org/jobs/unique",
    title: "Community Ranger",
    organisation: "Community Trust",
    description: "Protect wetland habitats and lead community conservation projects.",
    location: "Cambridge",
  });
  await imported(original, 2, [posting]);
  const originalJob = (
    await db.query<{ id: number }>("select id from public.directory_jobs where title='Community Ranger'")
  ).rows[0].id;
  const url = "https://community.example.org/jobs/unique";
  const id = await receive(url, "review@example.org");
  const claim = (
    await db.query<{ s: { lease_token: string } }>("select public.claim_job_url_submission($1) s", [id])
  ).rows[0].s;
  const source = (
    await db.query<{ source: number }>(
      'select public.attach_job_url_submission($1,$2,\'{"complete":true,"count":1}\',\'{"kind":"job","intervalHours":12}\') source',
      [id, claim.lease_token],
    )
  ).rows[0].source;
  expect(
    (await db.query<{ status: string }>("select status from public.job_url_submissions where id=$1", [id]))
      .rows[0].status,
  ).toBe("ready");
  expect(
    (
      await db.query<{ enabled: boolean }>("select enabled from public.directory_sources where id=$1", [
        source,
      ])
    ).rows[0].enabled,
  ).toBe(false);
  expect((await imported(source, 1, [{ ...posting, source_url: url, canonical_url: url }])).superseded).toBe(
    true,
  );
  await expect(
    db.query("select public.review_job_url_submission($1,'approve',null,false)", [id]),
  ).rejects.toThrow("Confirm");
  await db.query("select public.review_job_url_submission($1,'approve',null,true)", [id]);
  await imported(source, 2, [
    { ...posting, source_url: url, canonical_url: url, feed_hash: "community-direct" },
  ]);
  const job = (
    await db.query(
      "select id,source_url from public.directory_jobs where title='Community Ranger' and is_active",
    )
  ).rows[0];
  expect(job).toEqual({ id: originalJob, source_url: url });
  await db.query("update public.directory_sources set last_error='HTTP 403' where id=$1", [source]);
  expect(
    (await db.query<{ status: string }>("select status from public.job_url_submissions where id=$1", [id]))
      .rows[0].status,
  ).toBe("needs_review");
  await db.query("select public.change_directory_source($1,'remove')", [source]);
  expect(
    (await db.query("select id,source_url from public.directory_jobs where id=$1", [originalJob])).rows[0],
  ).toEqual({ id: originalJob, source_url: posting.source_url });
});
it("limits intake atomically and removes contact and rate details under retention rules", async () => {
  for (let i = 0; i < 10; i++)
    await receive(`https://limits.example.org/jobs/${i}`, "limits@example.org", false, "b".repeat(64));
  await expect(
    receive("https://limits.example.org/jobs/extra", "limits@example.org", false, "b".repeat(64)),
  ).rejects.toThrow("rate limit");
  const id = await receive(
    "https://retention.example.org/jobs/one",
    "retention@example.org",
    true,
    "c".repeat(64),
  );
  await db.query(
    "update public.job_url_submissions set status='declined',resolved_at=now()-interval '91 days',created_at=now()-interval '92 days' where id=$1",
    [id],
  );
  await db.exec("select public.retain_job_url_submissions()");
  expect(
    (await db.query("select email,rate_key,brevo_status from public.job_url_submissions where id=$1", [id]))
      .rows[0],
  ).toEqual({ email: null, rate_key: null, brevo_status: "suppressed" });
});
async function saved(name: string) {
  const result = await db.query<{ id: number }>("select public.save_directory_source($1,$2,$3) as id", [
    `https://${name}.example.org/jobs`,
    name,
    JSON.stringify({ kind: "html", intervalHours: 12 }),
  ]);
  return result.rows[0].id;
}
async function enable(id: number) {
  await db.query('select public.record_directory_source_check($1,1,\'{"complete":true,"count":1}\')', [id]);
  await db.query("select public.change_directory_source($1,'resume',null,true)", [id]);
}
const card = postingCard({
  url: "https://employer.example.org/jobs/1",
  title: "Ecologist",
  organisation: "Nature Trust",
  description: "Survey woodland habitats and lead a team of volunteers.",
  location: "London",
});
card.source_content_kind = "advert";
async function imported(
  id: number,
  revision: number,
  items = [card],
  check: object = { complete: true, count: items.length },
) {
  const result = await db.query<{ result: Record<string, unknown> }>(
    "select public.import_directory_source($1,$2,$3,$4) as result",
    [id, revision, JSON.stringify(items), JSON.stringify(check)],
  );
  return result.rows[0].result;
}

it("preserves a numbered publisher advert across title and slug edits without merging different requisitions", async () => {
  const source = await saved("numbered-publisher");
  await enable(source);
  const original = postingCard({
    url: "https://environmentjob.co.uk/jobs/987654-original-role",
    title: "Original role",
    organisation: "Numbered Trust",
    description: "Lead habitat restoration and coordinate conservation volunteers.",
    location: "Exeter",
  });
  const check = (count: number) => ({ kind: "rss", complete: true, count });
  await imported(source, 2, [original], check(1));
  const originalId = (
    await db.query<{ job_id: number }>(
      "select job_id from public.directory_source_jobs where source_id=$1 and external_id=$2",
      [source, original.feed_id],
    )
  ).rows[0].job_id;
  const revised = postingCard({
    url: "https://environmentjob.co.uk/jobs/987654-revised-role",
    title: "Revised role",
    organisation: "Numbered Trust",
    description: "Lead habitat restoration and coordinate conservation volunteers.",
    location: "Exeter",
  });
  await imported(source, 2, [revised], check(1));
  expect(
    (await db.query("select id,title,source_url from public.directory_jobs where id=$1", [originalId]))
      .rows[0],
  ).toEqual({ id: originalId, title: "Revised role", source_url: revised.source_url });
  const distinct = {
    ...revised,
    feed_id: "distinct-numbered-role",
    feed_hash: "different-numbered-hash",
    source_url: "https://environmentjob.co.uk/jobs/987655-revised-role",
    canonical_url: "https://environmentjob.co.uk/jobs/987655-revised-role",
  };
  await imported(source, 2, [distinct], check(1));
  expect(
    (
      await db.query(
        "select count(distinct job_id)::int n from public.directory_source_jobs where source_id=$1 and is_present",
        [source],
      )
    ).rows[0],
  ).toEqual({ n: 2 });
  expect(
    (
      await db.query(
        "select is_present from public.directory_source_jobs where source_id=$1 and external_id=$2",
        [source, original.feed_id],
      )
    ).rows[0],
  ).toEqual({ is_present: false });
});
it.each(["rss", "adaptive"])(
  "retains unexpired adverts across a rotating %s feed window and expires older entries",
  async (kind) => {
    const source = await saved(`rolling-${kind}`);
    await enable(source);
    const item = (id: string, closesAt: string) =>
      postingCard({
        url: `https://rolling-${kind}.example.org/${id}`,
        title: `Rolling ${kind} ${id}`,
        organisation: `Rolling ${kind} Trust`,
        description: "Restore habitats and coordinate conservation volunteers.",
        closesAt,
      });
    const future = new Date(Date.now() + 86400000).toISOString();
    const first = item("first", future),
      second = item("second", future);
    const expired = item("expired", new Date(Date.now() - 86400000).toISOString());
    const preview = (items: (typeof first)[]) => ({
      kind,
      complete: true,
      count: items.length,
      ...(kind === "adaptive"
        ? {
            coverage: "rolling",
            adaptive: {
              version: 1,
              verified: true,
              queue: [],
              seenIds: items.map((j) => j.feed_id),
              issues: [],
            },
          }
        : {}),
    });
    await imported(source, 2, [first, expired], preview([first, expired]));
    await imported(source, 2, [second], preview([second]));
    await imported(source, 2, [], preview([]));
    expect(
      (
        await db.query(
          "select external_id from public.directory_source_jobs where source_id=$1 and is_present order by external_id",
          [source],
        )
      ).rows,
    ).toEqual([{ external_id: first.feed_id }, { external_id: second.feed_id }]);
    expect(
      (
        await db.query(
          "select j.is_active from public.directory_jobs j join public.directory_source_jobs l on l.job_id=j.id where l.source_id=$1 and l.external_id=$2",
          [source, expired.feed_id],
        )
      ).rows[0],
    ).toEqual({ is_active: false });
  },
);
it("imports verified batches without withdrawing unseen jobs, then withdraws only after complete discovery", async () => {
  const source = await saved("partial-discovery");
  await enable(source);
  const first = postingCard({
    url: "https://partial.example.org/one",
    title: "Ecologist",
    organisation: "Partial Trust",
    description: "Survey habitats and coordinate restoration work.",
    location: "Exeter",
  });
  const second = postingCard({
    url: "https://partial.example.org/two",
    title: "Ranger",
    organisation: "Partial Trust",
    description: "Manage habitats and coordinate restoration volunteers.",
    location: "Exeter",
  });
  await imported(source, 2, [first, second]);
  const checkpoint = {
    kind: "adaptive",
    complete: false,
    count: 1,
    adaptive: {
      version: 1,
      verified: true,
      queue: [{ url: second.source_url }],
      seenIds: [first.feed_id],
      issues: [],
    },
  };
  await imported(source, 2, [first], checkpoint);
  expect(
    (
      await db.query(
        "select count(*)::int n from public.directory_source_jobs where source_id=$1 and is_present",
        [source],
      )
    ).rows[0],
  ).toEqual({ n: 2 });
  await expect(imported(source, 2, [first], { ...checkpoint, complete: true })).rejects.toThrow(
    "incomplete discovery",
  );
  await imported(source, 2, [], {
    ...checkpoint,
    count: 0,
    complete: true,
    adaptive: { ...checkpoint.adaptive, queue: [] },
  });
  expect(
    (
      await db.query(
        "select external_id from public.directory_source_jobs where source_id=$1 and is_present",
        [source],
      )
    ).rows,
  ).toEqual([{ external_id: first.feed_id }]);
  expect(
    (
      await db.query(
        "select check_result->>'checkpoint' checkpoint from public.directory_sources where id=$1",
        [source],
      )
    ).rows[0],
  ).toEqual({ checkpoint: "true" });
});

it("keeps attributes tied to the canonical source hash and clears them when the advert changes", async () => {
  const source = await saved("attributes");
  await enable(source);
  const posting = postingCard({
    url: "https://quality.example.org/jobs/gis",
    title: "GIS Officer",
    organisation: "Quality Trust",
    description: "Use QGIS to map habitats. We offer annual leave.",
    location: "Exeter",
  });
  await imported(source, 2, [posting]);
  const [{ id }] = (
    await db.query<{ id: number }>(
      "select id from public.directory_jobs where organisation_name='Quality Trust'",
    )
  ).rows;
  await db.query("select public.apply_directory_job($1,$2,$3,true)", [
    id,
    posting.feed_hash,
    JSON.stringify({
      summary: "Map habitats",
      skill_slugs: ["gis"],
      benefit_slugs: ["paid-leave"],
      attributes_version: 1,
      attributes_hash: posting.feed_hash,
      attribute_evidence: { skills: { gis: "Use QGIS to map habitats" } },
    }),
  ]);
  expect(
    (
      await db.query(
        "select skill_slugs,benefit_slugs,attributes_version from public.directory_jobs where id=$1",
        [id],
      )
    ).rows[0],
  ).toEqual({ skill_slugs: ["gis"], benefit_slugs: ["paid-leave"], attributes_version: 1 });
  await imported(source, 2, [posting]);
  expect((await db.query("select skill_slugs from public.directory_jobs where id=$1", [id])).rows[0]).toEqual(
    { skill_slugs: ["gis"] },
  );
  await expect(
    db.query("update public.directory_jobs set skill_slugs=array['invented'] where id=$1", [id]),
  ).rejects.toThrow();
  await imported(source, 2, [
    { ...posting, feed_hash: "changed-attribute-advert", feed_text: "Manage habitat restoration instead" },
  ]);
  expect(
    (
      await db.query(
        "select skill_slugs,benefit_slugs,attributes_version from public.directory_jobs where id=$1",
        [id],
      )
    ).rows[0],
  ).toEqual({ skill_slugs: [], benefit_slugs: [], attributes_version: 0 });
});

it("automatically queues already summarised current jobs for the attribute backfill", async () => {
  const pending = (
    await db.query<{ jobs: { attributes_version: number }[] }>(
      "select public.directory_pending_source_jobs() jobs",
    )
  ).rows[0].jobs;
  expect(pending.some((job) => job.attributes_version === 0)).toBe(true);
  const result = await db.query<{ allowed: boolean }>(
    "select has_function_privilege('anon','public.directory_pending_source_jobs()','EXECUTE') allowed",
  );
  expect(result.rows[0].allowed).toBe(false);
});
it("keeps sources and audit history inaccessible to anonymous and ordinary authenticated clients", async () => {
  const permissions = await db.query<{ rls: boolean; readable: boolean; callable: boolean }>(
    "select relrowsecurity as rls,has_table_privilege('authenticated','public.directory_source_events','SELECT') as readable,has_function_privilege('anon','public.import_directory_source(bigint,integer,jsonb,jsonb)','EXECUTE') as callable from pg_class where oid='public.directory_source_events'::regclass",
  );
  expect(permissions.rows[0]).toEqual({ rls: true, readable: false, callable: false });
});

it("allows the existing automation role to use the invoker functions without public access", async () => {
  await db.exec("set role service_role");
  try {
    const id = await saved("service-role");
    await enable(id);
    expect(await imported(id, 2)).toMatchObject({ seen: 1 });
    const pending = await db.query<{ jobs: { source_content_kind: string; feed_text: string }[] }>(
      "select public.directory_pending_source_jobs() as jobs",
    );
    expect(pending.rows[0].jobs).toContainEqual(
      expect.objectContaining({
        source_content_kind: "advert",
        feed_text: card.feed_text,
      }),
    );
  } finally {
    await db.exec("reset role");
  }
});
it("saves untested sources paused and requires both a successful check and source review", async () => {
  const id = await saved("unreviewed");
  await expect(db.query("select public.change_directory_source($1,'resume')", [id])).rejects.toThrow(
    "Check the source successfully",
  );
  await db.query('select public.record_directory_source_check($1,1,\'{"complete":true,"count":1}\')', [id]);
  await expect(db.query("select public.change_directory_source($1,'resume')", [id])).rejects.toThrow(
    "Confirm the source access",
  );
  const result = await imported(id, 1);
  expect(result.superseded).toBe(true);
});
it("rejects incomplete snapshots, preserves job IDs and dates, and ignores outdated configuration revisions", async () => {
  const id = await saved("complete");
  await enable(id);
  expect(await imported(id, 2)).toMatchObject({ seen: 1, changed: 1 });
  const original = (
    await db.query<{ id: number; posted_at: Date }>(
      "select id,posted_at from public.directory_jobs where is_active",
    )
  ).rows[0];
  await expect(imported(id, 2, [], { complete: false, count: 0 })).rejects.toThrow("Only verified");
  await expect(imported(id, 2, [], { complete: true })).rejects.toThrow("Only verified");
  await expect(
    db.query("select public.import_directory_source($1,2,'null','{\"complete\":true,\"count\":0}')", [id]),
  ).rejects.toThrow("Only verified");
  expect(await imported(id, 2)).toMatchObject({ changed: 0 });
  expect(
    (await db.query("select id,posted_at from public.directory_jobs where id=$1", [original.id])).rows[0],
  ).toEqual(original);
  await db.query("select public.save_directory_source($1,'Changed',$2,'',$3)", [
    "https://complete.example.org/new-jobs",
    JSON.stringify({ kind: "html", intervalHours: 24 }),
    id,
  ]);
  expect((await imported(id, 2, [])).superseded).toBe(true);
  expect(
    (await db.query("select is_active from public.directory_jobs where id=$1", [original.id])).rows[0],
  ).toEqual({ is_active: true });
});
it("requires a second spaced empty observation and preserves a job supplied by another source", async () => {
  const a = await saved("empty-a"),
    b = await saved("empty-b");
  await enable(a);
  await enable(b);
  await imported(a, 2);
  await imported(b, 2);
  expect(await imported(a, 2, [])).toMatchObject({ awaiting_empty_confirmation: true });
  await db.query("update public.directory_sources set checked_at=now()-interval '16 minutes' where id=$1", [
    a,
  ]);
  expect(await imported(a, 2, [])).toMatchObject({ seen: 0 });
  const result = await db.query<{ present: boolean; active: boolean }>(
    "select l.is_present as present,j.is_active as active from public.directory_source_jobs l join public.directory_jobs j on j.id=l.job_id where l.source_id=$1",
    [b],
  );
  expect(result.rows[0]).toEqual({ present: true, active: true });
});

it("matches one dated submission without location, preserves its ID and preferred URL, and rejects ambiguous or conflicting matches", async () => {
  const original = await saved("dated-feed");
  await enable(original);
  const closesAt = new Date(Date.now() + 86400000 * 7).toISOString();
  const job = postingCard({
    url: "https://board.example.org/dated-role",
    title: "Dated Field Research Officer",
    organisation: "Dated Nature Trust",
    description: "Lead research and coordinate habitat surveys.",
    location: "London",
    country: "GB",
    closesAt,
  });
  await imported(original, 2, [job]);
  const find = async (p: object) =>
    (await db.query<{ id: number | null }>("select private.directory_find_job($1) id", [JSON.stringify(p)]))
      .rows[0].id;
  const candidate = {
    ...job,
    feed_id: "direct-role",
    source_url: "https://trust.example.org/dated-role",
    canonical_url: "https://trust.example.org/dated-role",
    location_text: "Location not stated",
    feed_hash: "direct-hash",
  };
  const id = await find(candidate);
  expect(id).toBeTypeOf("number");
  expect(await find({ ...candidate, closes_at: null })).toBeNull();
  expect(await find({ ...candidate, country_code: "US" })).toBeNull();
  expect(await find({ ...candidate, location_text: "Exeter" })).toBeNull();
  expect(await find({ ...candidate, _source_id: original })).toBeNull();
  const source = await saved("dated-direct");
  await enable(source);
  await db.query("update public.directory_sources set submission_priority=now() where id=$1", [source]);
  await imported(source, 2, [candidate]);
  expect(
    (
      await db.query(
        "select id,source_url from public.directory_jobs where title=$1 and is_active and merged_into is null",
        [job.title],
      )
    ).rows,
  ).toEqual([{ id, source_url: candidate.source_url }]);
  // Two locations advertised simultaneously are not proof of one vacancy.
  const ambiguousTitle = "Ambiguous Field Research Officer";
  await imported(original, 2, [
    {
      ...job,
      title: ambiguousTitle,
      feed_id: "north",
      source_url: "https://board.example.org/north",
      canonical_url: "https://board.example.org/north",
    },
    {
      ...job,
      title: ambiguousTitle,
      feed_id: "south",
      location_text: "Exeter",
      source_url: "https://board.example.org/south",
      canonical_url: "https://board.example.org/south",
    },
  ]);
  expect(await find({ ...candidate, title: ambiguousTitle })).toBeNull();
});

it("recognises verified full-name acronym expansions and rounded deadlines without merging unrelated employers", async () => {
  const names = (
    await db.query<Record<string, string>>(
      "select private.directory_org('NRT Cymru (Nature Restoration Trust)') a,private.directory_org('Nature Restoration Trust') b,private.directory_org('Alpha Bird Conservation (ABC)') c,private.directory_org('Another Bird Charity (ABC)') d,private.directory_org('Nature Trust (Scotland)') regional",
    )
  ).rows[0];
  expect(names.a).toBe(names.b);
  expect(names.c).not.toBe(names.d);
  expect(names.regional).toBe("nature trust scotland");
  const source = await saved("employer-expansion");
  await enable(source);
  const date = new Date(Date.now() + 86400000 * 10).toISOString().slice(0, 10);
  const job = postingCard({
    url: "https://board.example.org/acronym-role",
    title: "Regional Habitat Scientist",
    organisation: "NRT Cymru (Nature Restoration Trust)",
    location: "Bangor",
    country: "GB",
    description: "Deliver habitat research and conservation monitoring.",
    closesAt: date + "T23:55:00Z",
  });
  await imported(source, 2, [job]);
  const found = await db.query<{ id: number | null }>("select private.directory_find_job($1) id", [
    JSON.stringify({
      ...job,
      feed_id: "direct-acronym-role",
      source_url: "https://trust.example.org/acronym-role",
      canonical_url: "https://trust.example.org/acronym-role",
      organisation_name: "Nature Restoration Trust",
      closes_at: date + "T23:59:59.999Z",
    }),
  ]);
  expect(found.rows[0].id).toBeTypeOf("number");
});
