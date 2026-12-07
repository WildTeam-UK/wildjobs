-- A publisher's numeric advert ID survives a changed display-title slug.
-- This is an existing job-board URL contract, never a heuristic for arbitrary employer URLs.
select pg_catalog.pg_advisory_xact_lock(742091);
create or replace function private.directory_numbered_advert(value text) returns text
language sql immutable as $$
 select pg_catalog.substring(value, '^https?://(?:www\.)?environmentjob\.co\.uk/(?:jobs|posts)/([0-9]+)(?:-[^/?#]*)?/?(?:[?#].*)?$')
$$;
revoke all on function private.directory_numbered_advert(text) from public,anon,authenticated;
grant execute on function private.directory_numbered_advert(text) to service_role;
create index directory_jobs_numbered_advert_idx on public.directory_jobs (private.directory_numbered_advert(canonical_url)) where merged_into is null and private.directory_numbered_advert(canonical_url) is not null;
create or replace function private.directory_find_job(p jsonb,exclude_id bigint default null)
returns bigint language sql stable set search_path='' as $$
 select coalesce((
  select j.id from public.directory_jobs j
  where private.directory_numbered_advert(coalesce(p->>'canonical_url',p->>'source_url')) is not null
   and j.merged_into is null and j.id is distinct from exclude_id
   and private.directory_numbered_advert(j.canonical_url) is not null
   and private.directory_numbered_advert(j.canonical_url)=private.directory_numbered_advert(coalesce(p->>'canonical_url',p->>'source_url'))
   and (private.directory_org(j.organisation_name)=private.directory_org(p->>'organisation_name') or private.directory_org(p->>'organisation_name') in ('','organisation not stated') or private.directory_org(j.organisation_name)='organisation not stated')
   and (coalesce(j.country_code,'')='' or coalesce(p->>'country_code','')='' or j.country_code=p->>'country_code')
  order by j.id limit 1
 ),(
select j.id from public.directory_jobs j where j.merged_into is null and j.id is distinct from exclude_id and (
  (j.canonical_url=coalesce(p->>'canonical_url',p->>'source_url')
   and private.directory_normalise(j.title)=private.directory_normalise(p->>'title')
   and (private.directory_org(j.organisation_name)=private.directory_org(p->>'organisation_name') or private.directory_org(p->>'organisation_name') in ('','organisation not stated') or private.directory_org(j.organisation_name)='organisation not stated')
   and (j.feed_hash=p->>'feed_hash' or private.directory_place(j.location_text)=private.directory_place(p->>'location_text') or private.directory_place(p->>'location_text') in ('','location not stated') or private.directory_place(j.location_text)='location not stated'))
  or (j.identity_key=private.directory_identity(p) and j.is_active and abs(extract(epoch from (j.posted_at-(p->>'posted_at')::timestamptz)))<=2592000
   and coalesce(j.closes_at,j.posted_at+interval '720 hours')>now()
   and not exists(select 1 from public.directory_source_jobs same_source where same_source.job_id=j.id and same_source.source_id=coalesce((p->>'_source_id')::bigint,(p->>'primary_source_id')::bigint) and same_source.external_id<>p->>'feed_id' ))
 ) order by j.id limit 1
 ),(
  select min(j.id) from public.directory_jobs j
  where j.merged_into is null and j.id is distinct from exclude_id and j.is_active
   and private.directory_org(p->>'organisation_name') not in ('','organisation not stated')
   and private.directory_org(j.organisation_name)=private.directory_org(p->>'organisation_name')
   and private.directory_normalise(j.title)=private.directory_normalise(p->>'title')
   and (j.closes_at at time zone 'UTC')::date=((p->>'closes_at')::timestamptz at time zone 'UTC')::date and j.closes_at>now()
   and abs(extract(epoch from (j.posted_at-(p->>'posted_at')::timestamptz)))<=2592000
   and (private.directory_place(j.location_text)=private.directory_place(p->>'location_text')
    or private.directory_place(p->>'location_text') in ('','location not stated')
    or private.directory_place(j.location_text) in ('','location not stated'))
   and (coalesce(j.country_code,'')='' or coalesce(p->>'country_code','')='' or j.country_code=p->>'country_code')
   and not exists(select 1 from public.directory_source_jobs same_source
    where same_source.job_id=j.id and same_source.source_id=coalesce((p->>'_source_id')::bigint,(p->>'primary_source_id')::bigint)
    and same_source.external_id<>p->>'feed_id')
  having count(*)=1
 ))
$$;

-- Refresh private lookup keys without changing public IDs, content or AI hashes.
create or replace function public.import_directory_source(
 p_source_id bigint,p_revision integer,p_items jsonb,p_check jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare source public.directory_sources; result jsonb; snapshot jsonb; adaptive boolean; complete boolean; rolling boolean;
begin
 perform pg_advisory_xact_lock(742091);
 select * into source from public.directory_sources where id=p_source_id for update;
 if not found or source.removed_at is not null or not source.enabled or source.configuration_revision<>p_revision then
  return jsonb_build_object('seen',0,'changed',0,'superseded',true);
 end if;
 if not private.directory_source_verified(p_check) or jsonb_typeof(p_items) is distinct from 'array'
   or coalesce((p_check->>'count')::integer,-1)<>jsonb_array_length(p_items) then
  raise check_violation using message='Only verified source batches may update listings.';
 end if;
 adaptive=coalesce(p_check->>'kind'='adaptive',false);
 complete=coalesce(p_check->>'complete'='true',false);
 rolling=coalesce(p_check->>'kind'='rss' or p_check->>'coverage'='rolling',false);
 snapshot=p_items;
 if adaptive then
  if jsonb_array_length(p_check#>'{adaptive,seenIds}')>1500 or jsonb_array_length(p_check#>'{adaptive,queue}')>1500 then
   raise check_violation using message='The discovery checkpoint exceeds its budget.';
  end if;
  if complete and (jsonb_array_length(p_check#>'{adaptive,queue}')<>0 or jsonb_array_length(p_check#>'{adaptive,issues}')<>0) then
   raise check_violation using message='An incomplete discovery cannot withdraw existing listings.';
  end if;
  p_check=p_check||jsonb_build_object('checkpoint',true,'discoveredCount',jsonb_array_length(p_check#>'{adaptive,seenIds}'));
 end if;
 if adaptive or rolling then
  -- A rolling feed is a recent-items window, never proof that an older advert was withdrawn.
  -- Public deadline filtering still expires retained adverts normally.
  select coalesce(jsonb_agg(payload),'[]'::jsonb) into snapshot from (
   select value as payload from jsonb_array_elements(p_items)
   union all
   select l.payload from public.directory_source_jobs l where l.source_id=p_source_id
    and (case when rolling then l.is_present and coalesce((l.payload->>'closes_at')::timestamptz,(l.payload->>'posted_at')::timestamptz+interval '30 days')>now()
      when complete then (p_check#>'{adaptive,seenIds}') ? l.external_id else l.is_present end)
    and not exists(select 1 from jsonb_array_elements(p_items) i where i->>'feed_id'=l.external_id
      or private.directory_numbered_advert(coalesce(i->>'canonical_url',i->>'source_url'))=private.directory_numbered_advert(coalesce(l.payload->>'canonical_url',l.payload->>'source_url')))
  ) combined;
 end if;
 if complete and jsonb_array_length(snapshot)=0 and source.last_seen_count>0 and
  (source.check_result->>'count' is distinct from '0' or source.checked_at>now()-interval '10 minutes') then
  perform public.record_directory_source_check(p_source_id,p_revision,p_check);
  update public.directory_sources set next_feed_at=now()+interval '15 minutes' where id=p_source_id;
  return jsonb_build_object('seen',0,'changed',0,'awaiting_empty_confirmation',true);
 end if;
 result=public.import_directory_feed(p_source_id,source.feed_url,snapshot);
 if complete and adaptive and not rolling then p_check=p_check||jsonb_build_object('count',jsonb_array_length(snapshot));end if;
 update public.directory_sources set check_result=p_check,checked_at=now(),
  next_feed_at=case when not complete and jsonb_array_length(p_check#>'{adaptive,queue}')>0 then now()+interval '1 minute'
    when not complete then now()+interval '15 minutes'
    else now()+make_interval(hours=>coalesce((configuration->>'intervalHours')::integer,12)) end,
  last_error=case when not complete and jsonb_array_length(p_check#>'{adaptive,issues}')>0 then left(p_check->>'message',800) else null end
 where id=p_source_id;
 insert into public.directory_source_events(source_id,action,detail) values(p_source_id,'imported',p_check||result);
 return result||jsonb_build_object('seen',jsonb_array_length(p_items),'complete',complete);
end $$;


-- Repair only currently present copies of the same publisher advert; retain original saved-job IDs.
do $$ declare r record; begin
 for r in select j.id from public.directory_jobs j join (
  select private.directory_numbered_advert(canonical_url) advert from public.directory_jobs
  where is_active and merged_into is null and private.directory_numbered_advert(canonical_url) is not null
  group by 1 having count(*)>1
 ) duplicates on duplicates.advert=private.directory_numbered_advert(j.canonical_url)
 where j.is_active and j.merged_into is null order by j.id
 loop perform private.refresh_directory_job(r.id); end loop;
end $$;
