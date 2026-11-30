import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, expect, it } from "vitest";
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
  for (const name of [
    "20261101224153_self_service_directory_sources",
    "20261101225639_duplicate_advert_location_matching",
    "20261103124240_career_guide_pilots",
    "20261103172307_career_guide_expansion",
    "20261110095239_career_page_sources",
    "20261110132906_job_attributes_and_automation",
  ])
    await db.exec(await migration(name));
  await db.exec((await migration("20261129111819_background_guide_automation")).split("-- Hourly cheap")[0]);
  await db.exec(await migration("20261130140403_complete_career_guide_backlog"));
  await db.exec(await migration("20261130141853_career_guide_taxonomy_progress"));
  await db.exec(
    "grant all on public.directory_jobs,public.directory_organisations,public.directory_settings,public.directory_runs,public.directory_saved_jobs to service_role;grant usage,select on all sequences in schema public to service_role;",
  );
}, 30000);
afterAll(async () => {
  await db.close();
});
const catalogue = "a".repeat(64);
async function claim() {
  return (
    await db.query<{ claim: { lease: string; discover: boolean } | null }>(
      "select public.claim_directory_guide_refresh($1) as claim",
      [catalogue],
    )
  ).rows[0].claim;
}
async function finish(lease: string, success = true) {
  return (
    await db.query<{ ok: boolean }>("select public.finish_directory_guide_refresh($1,$2,'{}') as ok", [
      lease,
      success,
    ])
  ).rows[0].ok;
}
it("persists idle detection, excludes overlapping workers, retries failures and rechecks after day rollover", async () => {
  const first = (await claim())!;
  expect(first.discover).toBe(true);
  expect(await claim()).toBeNull();
  expect(await finish("00000000-0000-0000-0000-000000000000")).toBe(false);
  expect(await finish(first.lease, false)).toBe(true);
  const retry = (await claim())!;
  expect(retry.discover).toBe(true);
  await finish(retry.lease);
  expect(await claim()).toBeNull();
  await db.exec(
    "update private.directory_guide_automation set completed_hash='yesterday',discovery_at=now()-interval '25 hours'",
  );
  const nextDay = (await claim())!;
  expect(nextDay.discover).toBe(true);
  await finish(nextDay.lease);
});
it("resumes pending classifications and candidates, respects retry dates, and detects changes to old archive jobs", async () => {
  await db.exec(
    "update private.directory_guide_automation set lease_id=null,lease_until=null,completed_hash=private.directory_guide_input_hash('" +
      catalogue +
      "'),discovery_at=now(),last_result='{}'",
  );
  expect(await claim()).toBeNull();
  await db.exec(
    "insert into public.career_guide_backlog(slug,label,title_keys,adverts,employers,evidence_hash,status,reason) values('lawyer','Lawyer',array['attorney'],10,2,'fixture','eligible','Awaiting research')",
  );
  const pending = (await claim())!;
  expect(pending).not.toBeNull();
  await finish(pending.lease);
  await db.exec(
    "update public.career_guide_backlog set status='deferred',next_attempt_at=now()+interval '6 hours',reason='Sources unavailable'",
  );
  expect(await claim()).toBeNull();
  await db.exec('update private.directory_guide_automation set last_result=\'{"backlog":{"unassessed":4}}\'');
  const resume = (await claim())!;
  expect(resume).not.toBeNull();
  await finish(resume.lease);
  await db.exec(
    'update private.directory_guide_automation set last_result=\'{"backlog":{"taxonomy_pending":true}}\'',
  );
  const taxonomy = (await claim())!;
  expect(taxonomy).not.toBeNull();
  await finish(taxonomy.lease);
  await db.exec(
    "insert into public.directory_jobs(feed_id,slug,source_url,title,organisation_name,feed_text,feed_hash,summary,location_text,salary_text,posted_at) values('old-job','old-job','https://example.invalid/old','Attorney','Nature Trust','Legal conservation work','old-hash','Legal work','Exeter','Not stated','2020-01-01')",
  );
  const old = (await claim())!;
  expect(old).not.toBeNull();
  await finish(old.lease);
  await db.exec("update public.directory_jobs set salary_text='£40000' where feed_id='old-job'");
  const changed = (await claim())!;
  expect(changed).not.toBeNull();
  await finish(changed.lease);
  await db.exec("set role anon");
  await expect(db.query("select * from public.career_guide_backlog")).rejects.toThrow(/permission denied/);
  await expect(db.query("select * from public.career_guide_title_assessments")).rejects.toThrow(
    /permission denied/,
  );
  await expect(db.query("select public.get_career_guide_discovery_progress()")).rejects.toThrow(
    /permission denied/,
  );
  await db.exec("reset role");
});
it("detects relevant job, evidence and alias changes without reacting to observation timestamps", async () => {
  await db.exec(
    "insert into public.directory_jobs(feed_id,slug,source_url,title,organisation_name,feed_text,feed_hash,summary,location_text,salary_text,posted_at) values('fixture','fixture','https://example.invalid/1','Ranger','Nature Trust','Full time habitat work','hash','Habitat work','Exeter','Not stated',now())",
  );
  const changed = (await claim())!;
  expect(changed).not.toBeNull();
  await finish(changed.lease);
  await db.exec("update public.directory_jobs set updated_at=now(),last_seen_at=now()");
  expect(await claim()).toBeNull();
  await db.exec("update public.directory_jobs set closes_at=now()+interval '2 days'");
  const deadline = (await claim())!;
  expect(deadline).not.toBeNull();
  await finish(deadline.lease);
  await db.exec("insert into public.directory_role_aliases(normalized_title,role_slug)values('ranger',null)");
  const alias = (await claim())!;
  expect(alias).not.toBeNull();
  await finish(alias.lease);
  await db.exec(
    "insert into public.directory_guide_evidence(job_id,feed_hash,source_url,source_kind,source_text) select id,feed_hash,source_url,'advert',repeat('Detailed habitat work ',20) from public.directory_jobs where feed_id='fixture'",
  );
  const evidence = (await claim())!;
  expect(evidence).not.toBeNull();
  await finish(evidence.lease);
  // An old completed fingerprint cannot consume changes that arrived during its lease.
  await db.exec("update public.directory_jobs set salary_text='£30000 per year'");
  const lease = (await claim())!;
  await db.exec("update public.directory_jobs set salary_text='£35000 per year'");
  await finish(lease.lease);
  const concurrent = (await claim())!;
  expect(concurrent).not.toBeNull();
  await finish(concurrent.lease);
});
it("hides unpublished generated families and denies public maintenance writes", async () => {
  await db.exec(
    "insert into public.career_guide_families(slug,label,title_keys,content)values('ranger','Ranger',array['ranger'],'{}')",
  );
  await db.exec("set role anon");
  expect((await db.query("select slug from public.career_guide_families")).rows).toEqual([]);
  await expect(db.query("select public.claim_directory_guide_refresh($1)", [catalogue])).rejects.toThrow(
    /permission denied/,
  );
  await expect(
    db.exec(
      "insert into public.career_guide_families(slug,label,title_keys,content)values('untrusted','Untrusted',array['untrusted'],'{}')",
    ),
  ).rejects.toThrow(/permission denied/);
  await db.exec("reset role");
  await db.exec(
    "insert into public.career_guide_revisions(guide_slug,input_hash,content,evidence,status,reviewed_at)values('ranger','hash','{}','{}','published',now())",
  );
  await db.exec("set role anon");
  expect((await db.query("select slug from public.career_guide_families")).rows).toEqual([
    { slug: "ranger" },
  ]);
  await db.exec("reset role");
});
it("reports actual card changes while retaining cache entries for unchanged imports and detecting withdrawals", async () => {
  const created = await db.query<{ id: number }>(
    "select public.save_directory_source('https://fixture.example.org/jobs','Fixture','{\"kind\":\"html\",\"intervalHours\":12}') as id",
  );
  const id = created.rows[0].id;
  await db.query('select public.record_directory_source_check($1,1,\'{"complete":true,"count":1}\')', [id]);
  await db.query("select public.change_directory_source($1,'resume',null,true)", [id]);
  const item = {
    feed_id: "cache-fixture",
    feed_hash: "cache-hash",
    slug: "cache-fixture",
    source_url: "https://fixture.example.org/job/1",
    title: "Ranger",
    organisation_name: "Fixture Employer",
    feed_text: "Detailed habitat management work.",
    summary: "Habitat work",
    location_text: "Exeter",
    salary_text: "Not stated",
    posted_at: "2026-11-28T12:00:00Z",
  };
  async function imported(items: object[]) {
    return (
      await db.query<{ result: Record<string, unknown> }>(
        "select public.import_directory_source($1,2,$2,$3) as result",
        [id, JSON.stringify(items), JSON.stringify({ complete: true, count: items.length })],
      )
    ).rows[0].result;
  }
  expect(await imported([item])).toMatchObject({ changed: 1, public_changed: true });
  expect(await imported([item])).toMatchObject({ changed: 0, public_changed: false });
  await db.query(
    "update public.directory_sources set check_result='{\"complete\":true,\"count\":0}',checked_at=now()-interval '11 minutes' where id=$1",
    [id],
  );
  expect(await imported([])).toMatchObject({ changed: 0, public_changed: true });
});
