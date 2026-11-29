-- Service-only, durable guide scheduling. Visitors and feed checks do not rebuild guides.
create table public.career_guide_families (
  slug text primary key check (slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and length(slug)<=80),
  label text not null check(length(label) between 3 and 100),
  title_keys text[] not null check(cardinality(title_keys) between 1 and 200),
  content jsonb not null,
  research_evidence jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.career_guide_families enable row level security;
revoke all on public.career_guide_families from public,anon,authenticated;
grant select(slug,label,title_keys,content,created_at) on public.career_guide_families to anon,authenticated;
grant all on public.career_guide_families to service_role;
create policy published_family_read on public.career_guide_families for select to anon,authenticated
 using(exists(select 1 from public.career_guide_revisions r where r.guide_slug=career_guide_families.slug and r.status='published'));
-- Static and researched database catalogues share the existing revision/publication workflow.
alter table public.career_guide_revisions drop constraint career_guide_revisions_guide_slug_check,
 add constraint career_guide_revisions_guide_slug_check check(guide_slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and length(guide_slug)<=80);
alter table public.directory_role_aliases drop constraint directory_role_aliases_role_slug_check,
 add constraint directory_role_aliases_role_slug_check check(role_slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and length(role_slug)<=80);

create table private.directory_guide_automation (
 id boolean primary key default true check(id),
 completed_hash text,
 completed_at timestamptz,
 lease_id uuid,
 lease_until timestamptz,
 pending_hash text,
 discovery_at timestamptz,
 last_result jsonb
);
alter table private.directory_guide_automation enable row level security;
revoke all on private.directory_guide_automation from public,anon,authenticated;
grant select,insert,update on private.directory_guide_automation to service_role;
insert into private.directory_guide_automation(id) values(true);

create function private.directory_guide_input_hash(p_catalogue_hash text) returns text
 language sql stable security invoker set search_path='' as $$
 select md5(p_catalogue_hash || (now() at time zone 'UTC')::date::text ||
 coalesce((select string_agg(md5(jsonb_build_array(j.id,j.title,j.organisation_name,j.source_url,j.source_name,
 j.sector_slugs,j.feed_text,j.salary_text,j.country_code,j.hours_type,j.engagement_type,j.posted_at,j.first_seen_at,
 j.closes_at,j.is_active,j.merged_into,j.feed_hash,j.salary_full_time_evidence,j.salary_evidence_hash)::text),'' order by j.id)
 from public.directory_jobs j where j.merged_into is null and
 (j.posted_at>=now()-interval '1 year' or (j.is_active and j.closes_at>now()))),'') ||
 coalesce((select string_agg(md5(jsonb_build_array(e.job_id,e.feed_hash,e.is_detailed)::text),'' order by e.job_id,e.feed_hash)
 from public.directory_guide_evidence e join public.directory_jobs j on j.id=e.job_id and j.feed_hash=e.feed_hash
 where j.merged_into is null and j.posted_at>=now()-interval '1 year'),'') ||
 coalesce((select string_agg(md5(jsonb_build_array(a.normalized_title,a.role_slug)::text),'' order by a.normalized_title)
 from public.directory_role_aliases a),'') ||
 coalesce((select string_agg(md5(jsonb_build_array(f.slug,f.title_keys,f.content)::text),'' order by f.slug)
 from public.career_guide_families f),''))
 $$;
create function public.claim_directory_guide_refresh(p_catalogue_hash text) returns jsonb
 language plpgsql security invoker set search_path='' as $$
declare state private.directory_guide_automation; fingerprint text; lease uuid; discover boolean;
begin
 if p_catalogue_hash is null or p_catalogue_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid catalogue fingerprint';end if;
 select * into state from private.directory_guide_automation where id for update;
 if state.lease_until>now() then return null;end if;
 fingerprint=private.directory_guide_input_hash(p_catalogue_hash);
 if fingerprint=state.completed_hash and state.discovery_at>now()-interval '24 hours' then return null;end if;
 lease=gen_random_uuid();
 discover=state.discovery_at is null or state.discovery_at<=now()-interval '24 hours';
 update private.directory_guide_automation set lease_id=lease,lease_until=now()+interval '10 minutes',
 pending_hash=fingerprint,discovery_at=case when discover then now() else discovery_at end where id;
 return jsonb_build_object('lease',lease,'discover',discover);
end $$;
create function public.finish_directory_guide_refresh(p_lease uuid,p_success boolean,p_result jsonb) returns boolean
 language plpgsql security invoker set search_path='' as $$
begin
 update private.directory_guide_automation set
 completed_hash=case when p_success then pending_hash else completed_hash end,
 completed_at=case when p_success then now() else completed_at end,
 lease_id=null,lease_until=null,pending_hash=null,last_result=p_result
 where id and lease_id=p_lease and lease_until>now();
 return found;
end $$;
revoke all on function private.directory_guide_input_hash(text),public.claim_directory_guide_refresh(text),
 public.finish_directory_guide_refresh(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function private.directory_guide_input_hash(text),public.claim_directory_guide_refresh(text),
 public.finish_directory_guide_refresh(uuid,boolean,jsonb) to service_role;

-- Compare actual card values, including withdrawals/merges, inside the import transaction.
-- last_seen_at/updated_at change on unchanged source observations and are not public content changes.
create function private.directory_public_fingerprint() returns text
 language sql stable security invoker set search_path='' as $$
 select md5(coalesce(string_agg(md5((to_jsonb(j)-'updated_at'-'last_seen_at')::text),'' order by id),''))
 from public.directory_jobs j
 $$;
revoke all on function private.directory_public_fingerprint() from public,anon,authenticated;
grant execute on function private.directory_public_fingerprint() to service_role;

create or replace function public.import_directory_source(
  p_source_id bigint,p_revision integer,p_items jsonb,p_check jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare source public.directory_sources; result jsonb; before_hash text;
begin
  perform pg_advisory_xact_lock(742091);
  select * into source from public.directory_sources where id=p_source_id for update;
  if not found or source.removed_at is not null or not source.enabled or source.configuration_revision<>p_revision then
    return jsonb_build_object('seen',0,'changed',0,'superseded',true,'public_changed',false);
  end if;
  if p_check->>'complete' is distinct from 'true' or jsonb_typeof(p_items) is distinct from 'array' then
    raise check_violation using message='Only complete verified source snapshots can replace current listings.';
  end if;
  if coalesce((p_check->>'count')::integer,-1)<>jsonb_array_length(p_items) then
    raise check_violation using message='Only complete verified source snapshots can replace current listings.';
  end if;
  -- A new empty result after a non-empty import needs a second successful observation.
  -- A parser silently returning an empty list must not withdraw a whole employer's jobs.
  if jsonb_array_length(p_items)=0 and source.last_seen_count>0 and
    (source.check_result->>'count' is distinct from '0' or source.checked_at>now()-interval '10 minutes') then
    perform public.record_directory_source_check(p_source_id,p_revision,p_check);
    update public.directory_sources set next_feed_at=now()+interval '15 minutes' where id=p_source_id;
    return jsonb_build_object('seen',0,'changed',0,'awaiting_empty_confirmation',true,'public_changed',false);
  end if;
  before_hash=private.directory_public_fingerprint();
  result=public.import_directory_feed(p_source_id,source.feed_url,p_items);
  update public.directory_sources set check_result=p_check,checked_at=now(),
    next_feed_at=now()+make_interval(hours=>coalesce((configuration->>'intervalHours')::integer,12)) where id=p_source_id;
  insert into public.directory_source_events(source_id,action,detail) values(p_source_id,'imported',p_check||result);
  return result || jsonb_build_object('public_changed',before_hash is distinct from private.directory_public_fingerprint());
end $$;


-- Hourly cheap fingerprint check; full guide reads only after relevant changes or UTC day rollover.
select cron.schedule('wildjobs-guide-automation','7 * * * *',$cron$
 select net.http_post(
  url:='https://jobs.wildteam.org.uk/api/automation/guides',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),
  body:='{}'::jsonb,timeout_milliseconds:=300000
 ) from vault.decrypted_secrets where name='wildjobs_automation_secret' and decrypted_secret<>''
 and exists(select 1 from public.directory_settings where id and enabled)
 order by created_at desc limit 1;
$cron$);
