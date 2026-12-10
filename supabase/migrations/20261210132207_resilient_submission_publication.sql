select pg_catalog.pg_advisory_xact_lock(742091);
alter table public.directory_jobs add column source_observed_at timestamptz;
create index directory_jobs_observed on public.directory_jobs(source_observed_at) where is_active and merged_into is null and closes_at is null;

-- Checkpoints remain private while an unfamiliar page is still being interpreted.
alter table public.job_url_submissions add column check_result jsonb;
alter table public.job_url_submissions add column check_attempts integer not null default 0 check(check_attempts>=0);
alter table public.job_url_submissions add column next_check_at timestamptz not null default now();
create index job_url_submissions_due on public.job_url_submissions(next_check_at,created_at) where status='received';
create or replace function public.claim_job_url_submission(p_id bigint default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result public.job_url_submissions;
begin
 with picked as (
  select id from public.job_url_submissions where (p_id is null or id=p_id)
   and ((status='received' and next_check_at<=now()) or (status='checking' and lease_until<now()))
  order by created_at,id for update skip locked limit 1
 ) update public.job_url_submissions s set status='checking',lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',
 check_attempts=check_attempts+1,updated_at=now() from picked where s.id=picked.id returning s.* into result;
 return case when result.id is null then null else to_jsonb(result) end;
end $$;

create or replace function private.refresh_directory_job(p_id bigint) returns bigint language plpgsql set search_path='' as $$
declare listing record; old public.directory_jobs; p jsonb; duplicate_id bigint; keeper bigint; loser bigint; cached boolean;
begin
 select * into old from public.directory_jobs where id=p_id for update;
 if not found then return null; end if;
 if old.merged_into is not null then return old.merged_into; end if;
 select l.*,s.name into listing from public.directory_source_jobs l join public.directory_sources s on s.id=l.source_id
 where l.job_id=p_id and l.is_present and s.removed_at is null order by s.submission_priority desc nulls last,l.source_id,l.external_id limit 1;
 if not found then update public.directory_jobs set is_active=false where id=p_id; return p_id; end if;
 p=listing.payload;
 cached=coalesce(p->>'ai_hash','')=listing.content_hash;
 update public.directory_jobs set
 primary_source_id=listing.source_id,primary_external_id=listing.external_id,source_name=listing.name,
 source_url=p->>'source_url',canonical_url=coalesce(p->>'canonical_url',p->>'source_url'),
 source_observed_at=(p->>'source_observed_at')::timestamptz,
 title=p->>'title',organisation_name=p->>'organisation_name',feed_text=left(p->>'feed_text',1200),feed_hash=listing.content_hash,
 processed_hash=case when cached then listing.content_hash when old.feed_hash=listing.content_hash then old.processed_hash else null end,
 summary=case when cached then p->>'summary' when old.feed_hash=listing.content_hash and old.processed_hash=old.feed_hash then old.summary else coalesce(p->>'summary',p->>'title') end,
 summary_source=case when cached or (old.feed_hash=listing.content_hash and old.processed_hash=old.feed_hash) then 'ai' else 'source' end,
 sector_slugs=case when cached then array(select jsonb_array_elements_text(coalesce(p->'sector_slugs','[]'))) when old.feed_hash=listing.content_hash then old.sector_slugs else '{}' end,
 course_slugs=case when cached then array(select jsonb_array_elements_text(coalesce(p->'course_slugs','[]'))) when old.feed_hash=listing.content_hash then old.course_slugs else '{}' end,
 skill_slugs=case when p->>'attributes_hash'=listing.content_hash and p->>'attributes_version'='1' then array(select jsonb_array_elements_text(coalesce(p->'skill_slugs','[]'))) else '{}' end,
 benefit_slugs=case when p->>'attributes_hash'=listing.content_hash and p->>'attributes_version'='1' then array(select jsonb_array_elements_text(coalesce(p->'benefit_slugs','[]'))) else '{}' end,
 attributes_version=case when p->>'attributes_hash'=listing.content_hash and p->>'attributes_version'='1' then 1 else 0 end,
 location_text=p->>'location_text',locality=p->>'locality',region=p->>'region',country_code=p->>'country_code',
 salary_text=p->>'salary_text',salary_min=(p->>'salary_min')::numeric,
 workplace=coalesce(p->>'workplace','On-site'),hours_type=coalesce(p->>'hours_type','Full time'),contract_type=coalesce(p->>'contract_type','Permanent'),engagement_type=coalesce(p->>'engagement_type','Paid'),
 posted_at=least(old.posted_at,(p->>'posted_at')::timestamptz),
 closes_at=coalesce((p->>'closes_at')::timestamptz,old.closes_at),
 last_seen_at=listing.last_seen_at,is_active=true,identity_key=private.directory_identity(p)
 where id=p_id;
 insert into public.directory_organisations(name,logo_url) values(p->>'organisation_name',nullif(p->>'logo_url',''))
 on conflict(name) do update set logo_url=coalesce(excluded.logo_url,public.directory_organisations.logo_url);
 duplicate_id=private.directory_find_job(p,p_id);
 if duplicate_id is not null then
  keeper=least(duplicate_id,p_id);loser=greatest(duplicate_id,p_id);
  update public.directory_source_jobs set job_id=keeper where job_id=loser;
  insert into public.directory_saved_jobs(user_id,job_id,saved_at)
   select user_id,keeper,saved_at from public.directory_saved_jobs where job_id=loser
   on conflict(user_id,job_id) do nothing;
  delete from public.directory_saved_jobs where job_id=loser;
  update public.directory_jobs set merged_into=keeper,is_active=false where id=loser or merged_into=loser;
  return private.refresh_directory_job(keeper);
 end if;
 return p_id;
end $$;

create function public.defer_directory_enrichment(p_jobs jsonb) returns integer
language plpgsql security invoker set search_path='' as $$
declare changed integer;
begin
 if jsonb_typeof(p_jobs) is distinct from 'array' or jsonb_array_length(p_jobs)>20 then raise check_violation;end if;
 update public.directory_source_jobs l set payload=payload||jsonb_build_object('enrichment_retry_at',now()+interval '15 minutes')
 from public.directory_jobs j where j.id=l.job_id and j.primary_source_id=l.source_id and j.primary_external_id=l.external_id
 and j.is_active and j.merged_into is null and l.is_present
 and exists(select 1 from jsonb_array_elements(p_jobs) requested where (requested->>'id')::bigint=j.id and requested->>'feed_hash'=l.content_hash and j.feed_hash=l.content_hash);
 get diagnostics changed=row_count;return changed;
end $$;
revoke all on function public.defer_directory_enrichment(jsonb) from public,anon,authenticated;
grant execute on function public.defer_directory_enrichment(jsonb) to service_role;

create or replace function public.directory_pending_source_jobs() returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg((to_jsonb(candidate)-'payload')||jsonb_build_object('feed_text',payload->>'feed_text',
  'participation_fee',payload->>'participation_fee','source_content_kind',coalesce(payload->>'source_content_kind','feed')) order by first_seen_at,id),'[]'::jsonb)
 from (
 select j.*,l.payload from public.directory_jobs j join public.directory_source_jobs l
  on l.source_id=j.primary_source_id and l.external_id=j.primary_external_id
 join public.directory_sources s on s.id=l.source_id
 where j.is_active and j.merged_into is null and l.is_present and s.enabled and s.removed_at is null
  and coalesce(j.closes_at,greatest(j.posted_at,j.source_observed_at)+interval '30 days')>now()
  and (j.processed_hash is distinct from j.feed_hash or j.attributes_version<1)
  and coalesce((l.payload->>'enrichment_retry_at')::timestamptz,now())<=now()
 order by j.first_seen_at,j.id limit 20
 ) candidate
$$;

create or replace function public.claim_directory_run(p_force boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 update public.directory_settings set running_until=now()+interval '5 minutes 15 seconds'
 where id and (enabled or p_force) and (running_until is null or running_until<now())
 and (p_force or next_feed_at<=now() or jsonb_array_length(public.directory_pending_source_jobs())>0);
 return found;
end $$;

create or replace function public.finish_directory_run(p_run_id bigint,p_stats jsonb,p_error text default null) returns void language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(742091);
 update public.directory_runs set status=case when p_error is null then 'complete' else 'partial' end,error=p_error,finished_at=now(),
 feed_seen=(p_stats->>'feed_seen')::integer,changed=(p_stats->>'changed')::integer,ai_completed=(p_stats->>'ai_completed')::integer,
 input_tokens=(p_stats->>'input_tokens')::integer,output_tokens=(p_stats->>'output_tokens')::integer,estimated_cost_usd=(p_stats->>'estimated_cost_usd')::numeric where id=p_run_id;
 update public.directory_settings set running_until=null,last_error=p_error,
 next_feed_at=least(coalesce((select min(next_feed_at) from public.directory_sources where enabled and removed_at is null),'9999-12-31'::timestamptz),
 coalesce((select min(coalesce((l.payload->>'enrichment_retry_at')::timestamptz,now())) from public.directory_jobs j
 join public.directory_source_jobs l on l.source_id=j.primary_source_id and l.external_id=j.primary_external_id
 join public.directory_sources s on s.id=l.source_id where j.is_active and j.merged_into is null and l.is_present and s.enabled and s.removed_at is null
 and (j.processed_hash is distinct from j.feed_hash or j.attributes_version<1) and coalesce(j.closes_at,greatest(j.posted_at,j.source_observed_at)+interval '30 days')>now()),'9999-12-31'::timestamptz)),
 last_feed_at=coalesce((select max(last_feed_at) from public.directory_sources),last_feed_at) where id;
end $$;

-- Only import-generated holds may clear automatically after an actual healthy import.
create or replace function private.hold_failed_url_submissions() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.last_error is not null or new.removed_at is not null then
  update public.job_url_submissions set status='needs_review',resolved_at=null,updated_at=now(),
   issue=left(case when new.removed_at is not null then 'The source was removed. Review this submission.' else 'Import needs attention: '||new.last_error end,800)
  where source_id=new.id and status='approved';
 elsif new.enabled and new.submission_priority is not null and new.check_result->>'complete'='true'
  and new.last_feed_at>=new.checked_at then
  update public.job_url_submissions set status='approved',issue=null,resolved_at=now(),updated_at=now()
  where source_id=new.id and status='needs_review' and issue like 'Import needs attention: %';
 end if;
 return new;
end $$;

create or replace function public.review_job_url_submission(p_id bigint,p_action text,p_actor uuid,p_reviewed boolean default false) returns bigint
language plpgsql security invoker set search_path='' as $$
declare s public.job_url_submissions; source public.directory_sources; r record;
begin
 perform pg_advisory_xact_lock(742091);
 select * into s from public.job_url_submissions where id=p_id for update;
 if not found then raise no_data_found using message='Submission not found.';end if;
 if p_action='retry' and s.status<>'approved' then
  update public.job_url_submissions set status='received',issue=null,lease_token=null,lease_until=null,check_result=null,check_attempts=0,next_check_at=now(),updated_at=now(),resolved_at=null where id=p_id;
 elsif p_action='decline' and s.status<>'approved' then
  update public.job_url_submissions set status='declined',issue='Not accepted. Contact the submitter with the reason.',lease_token=null,lease_until=null,updated_at=now(),resolved_at=now() where id=p_id;
 elsif p_action='approve' and s.status in ('ready','needs_review') then
  select * into source from public.directory_sources where id=s.source_id and removed_at is null for update;
  if not found then raise check_violation using message='Check and attach a valid source first.';end if;
  if not p_reviewed then raise check_violation using message='Confirm the original advert, organisation, access and reuse conditions.';end if;
  perform public.change_directory_source(source.id,'resume',p_actor,true);
  update public.directory_sources set submission_priority=now() where id=source.id;
  for r in select distinct job_id from public.directory_source_jobs where source_id=source.id loop perform private.refresh_directory_job(r.job_id);end loop;
  update public.job_url_submissions set status='approved',issue=null,resolved_at=now(),updated_at=now() where id=p_id;
 else raise check_violation using message='Choose an available review action.';end if;
 return s.source_id;
end $$;

create or replace function public.import_directory_feed(p_source_id bigint,p_feed_url text,p_items jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare source public.directory_sources; item jsonb; previous public.directory_source_jobs; card_id bigint; changed integer=0; r record;
begin
 -- Serialises source edits/imports and all merges without a second scheduler or queue.
 perform pg_advisory_xact_lock(742091);
 select * into source from public.directory_sources where id=p_source_id for update;
 if not found or source.removed_at is not null or not source.enabled or source.feed_url<>p_feed_url then return jsonb_build_object('seen',0,'changed',0); end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>5000 then raise exception 'Invalid feed items'; end if;
 update public.directory_source_jobs set is_present=false where source_id=p_source_id;
 for item in select value from jsonb_array_elements(p_items) loop
  item=item||jsonb_build_object('_source_id',p_source_id);
  select * into previous from public.directory_source_jobs where source_id=p_source_id and external_id=item->>'feed_id';
  if found then
   card_id=previous.job_id;
   if previous.content_hash<>item->>'feed_hash' then changed=changed+1; end if;
  else
   card_id=private.directory_find_job(item);
   if card_id is null then
    insert into public.directory_jobs(feed_id,slug,source_url,title,organisation_name,feed_text,feed_hash,summary,location_text,salary_text,posted_at)
     values('source:'||p_source_id||':'||md5(item->>'feed_id'),left(coalesce(item->>'slug','job'),120)||'-'||p_source_id||'-'||left(md5(item->>'feed_id'),10),item->>'source_url',item->>'title',item->>'organisation_name',item->>'feed_text',item->>'feed_hash',coalesce(item->>'summary',item->>'title'),item->>'location_text',item->>'salary_text',(item->>'posted_at')::timestamptz)
     returning id into card_id;
   end if;
   changed=changed+1;
  end if;
  insert into public.directory_source_jobs(source_id,external_id,job_id,content_hash,payload,is_present,last_seen_at)
   values(p_source_id,item->>'feed_id',card_id,item->>'feed_hash',item,true,now())
   on conflict(source_id,external_id) do update set content_hash=excluded.content_hash,
   payload=case when public.directory_source_jobs.content_hash=excluded.content_hash then public.directory_source_jobs.payload||jsonb_build_object('source_observed_at',excluded.payload->'source_observed_at') else excluded.payload||jsonb_build_object('posted_at',least((public.directory_source_jobs.payload->>'posted_at')::timestamptz,(excluded.payload->>'posted_at')::timestamptz),'closes_at',coalesce(excluded.payload->'closes_at',public.directory_source_jobs.payload->'closes_at')) end,
   is_present=true,last_seen_at=now();
 end loop;
 for r in select distinct job_id from public.directory_source_jobs where source_id=p_source_id loop perform private.refresh_directory_job(r.job_id);end loop;
 update public.directory_sources set last_feed_at=now(),next_feed_at=now()+interval '1 hour',last_error=null,last_seen_count=jsonb_array_length(p_items) where id=p_source_id;
 return jsonb_build_object('seen',jsonb_array_length(p_items),'changed',changed);
end $$;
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
 select coalesce(jsonb_agg(value||jsonb_build_object('source_observed_at',now())),'[]'::jsonb) into p_items from jsonb_array_elements(p_items);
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
    and (case when rolling then l.is_present and coalesce((l.payload->>'closes_at')::timestamptz,greatest((l.payload->>'posted_at')::timestamptz,(l.payload->>'source_observed_at')::timestamptz)+interval '30 days')>now()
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

-- Saving and public counts use the same actual source-observation lifetime.
alter policy saved_insert on public.directory_saved_jobs with check(
 user_id=(select auth.uid()) and exists(select 1 from public.directory_jobs where id=job_id and is_active and merged_into is null
 and coalesce(closes_at,greatest(posted_at,source_observed_at)+interval '30 days')>now())
);
create or replace function public.directory_card_counts() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('live',count(*),'pending',count(*)filter(where processed_hash is distinct from feed_hash))
 from public.directory_jobs where is_active and merged_into is null and coalesce(closes_at,greatest(posted_at,source_observed_at)+interval '30 days')>now()
$$;
