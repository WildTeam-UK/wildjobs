-- Every assessed title and every proposed occupation has a durable outcome.
-- Neither title classifications nor unpublished research are public content.
alter table public.career_guide_families drop constraint career_guide_families_title_keys_check,
 add constraint career_guide_families_title_keys_check check(cardinality(title_keys) between 1 and 10000);
create table public.career_guide_title_assessments (
 normalized_title text primary key,
 family_slug text,
 family_label text,
 disposition text not null check(disposition in ('occupation','ambiguous','not_job')),
 reason text not null,
 assessed_at timestamptz not null default now(),
 check((disposition='occupation') = (family_slug is not null and family_label is not null)),
 check(family_slug is null or (family_slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and length(family_slug)<=80))
);
create table public.career_guide_backlog (
 slug text primary key check(slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and length(slug)<=80),
 label text not null,
 title_keys text[] not null,
 adverts integer not null check(adverts>=0),
 employers integer not null check(employers>=0),
 evidence_hash text not null,
 status text not null check(status in ('below_threshold','eligible','deferred','published')),
 reason text not null,
 attempts integer not null default 0 check(attempts>=0),
 last_attempt_at timestamptz,
 next_attempt_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.career_guide_title_assessments enable row level security;
alter table public.career_guide_backlog enable row level security;
revoke all on public.career_guide_title_assessments,public.career_guide_backlog from public,anon,authenticated;
grant all on public.career_guide_title_assessments,public.career_guide_backlog to service_role;
create index career_guide_backlog_due on public.career_guide_backlog(next_attempt_at) where status in ('eligible','deferred');

-- All archive changes can affect eligibility. Preserve the existing cheap idle
-- check and lease instead of downloading the archive on every cron invocation.
create or replace function private.directory_guide_input_hash(p_catalogue_hash text) returns text
 language sql stable security invoker set search_path='' as $$
 select md5(p_catalogue_hash || (now() at time zone 'UTC')::date::text ||
 coalesce((select string_agg(md5(jsonb_build_array(j.id,j.title,j.organisation_name,j.source_url,j.source_name,
 j.sector_slugs,j.feed_text,j.salary_text,j.country_code,j.hours_type,j.engagement_type,j.posted_at,j.first_seen_at,
 j.closes_at,j.is_active,j.merged_into,j.feed_hash,j.salary_full_time_evidence,j.salary_evidence_hash)::text),'' order by j.id)
 from public.directory_jobs j where j.merged_into is null),'') ||
 coalesce((select string_agg(md5(jsonb_build_array(e.job_id,e.feed_hash,e.is_detailed)::text),'' order by e.job_id,e.feed_hash)
 from public.directory_guide_evidence e join public.directory_jobs j on j.id=e.job_id and j.feed_hash=e.feed_hash
 where j.merged_into is null),'') ||
 coalesce((select string_agg(md5(jsonb_build_array(a.normalized_title,a.role_slug)::text),'' order by a.normalized_title)
 from public.directory_role_aliases a),'') ||
 coalesce((select string_agg(md5(jsonb_build_array(f.slug,f.title_keys,f.content)::text),'' order by f.slug)
 from public.career_guide_families f),''))
 $$;
create or replace function public.claim_directory_guide_refresh(p_catalogue_hash text) returns jsonb
 language plpgsql security invoker set search_path='' as $$
declare state private.directory_guide_automation; fingerprint text; lease uuid; pending boolean;
begin
 if p_catalogue_hash is null or p_catalogue_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid catalogue fingerprint';end if;
 select * into state from private.directory_guide_automation where id for update;
 if state.lease_until>now() then return null;end if;
 fingerprint=private.directory_guide_input_hash(p_catalogue_hash);
 pending=coalesce((state.last_result->'backlog'->>'unassessed')::integer,0)>0 or exists(
  select 1 from public.career_guide_backlog where status in ('eligible','deferred') and next_attempt_at<=now()
 );
 if fingerprint=state.completed_hash and not pending and state.discovery_at>now()-interval '24 hours' then return null;end if;
 lease=gen_random_uuid();
 update private.directory_guide_automation set lease_id=lease,lease_until=now()+interval '10 minutes',
 pending_hash=fingerprint,discovery_at=now() where id;
 return jsonb_build_object('lease',lease,'discover',true);
end $$;

-- A worker can process the next pending candidate without waiting 24 hours.
-- Retry dates on individual blocked candidates bound spend and prevent starvation.
comment on table public.career_guide_backlog is 'All-archive occupation backlog; service-only evidence counts, publication outcomes and bounded retry dates.';
