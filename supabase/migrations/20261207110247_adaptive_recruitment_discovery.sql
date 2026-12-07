-- Source snapshots can arrive in verified batches. Incomplete reads never withdraw jobs.
create function private.directory_source_verified(p jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce((p->>'complete'='true') or (
  p->>'kind'='adaptive' and p#>>'{adaptive,version}'='1' and p#>>'{adaptive,verified}'='true'
  and jsonb_typeof(p#>'{adaptive,queue}')='array' and jsonb_typeof(p#>'{adaptive,seenIds}')='array'
 ),false);
$$;
revoke all on function private.directory_source_verified(jsonb) from public,anon,authenticated;
grant execute on function private.directory_source_verified(jsonb) to service_role;
create or replace function public.record_directory_source_check(
  p_source_id bigint,p_revision integer,p_result jsonb,p_actor uuid default null
) returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(742091);
  update public.directory_sources set check_result=p_result,checked_at=now(),
    last_error=case when private.directory_source_verified(p_result) then null else left(p_result->>'message',800) end
  where id=p_source_id and configuration_revision=p_revision and removed_at is null;
  if not found then return false;end if;
  insert into public.directory_source_events(source_id,actor_id,action,detail)
    values(p_source_id,p_actor,case when private.directory_source_verified(p_result) then 'checked' else 'failed' end,p_result);
  return true;
end $$;
create or replace function public.change_directory_source(
  p_source_id bigint,p_action text,p_actor uuid default null,p_reviewed boolean default false
) returns bigint language plpgsql security invoker set search_path='' as $$
declare source public.directory_sources; result bigint;
begin
  perform pg_advisory_xact_lock(742091);
  select * into source from public.directory_sources where id=p_source_id and removed_at is null for update;
  if not found then raise no_data_found using message='Source not found.';end if;
  if p_action='resume' then
    if not private.directory_source_verified(source.check_result) or source.checked_at is null or source.checked_at<now()-interval '7 days' then
      raise check_violation using message='Check the source successfully before enabling imports.';
    end if;
    if not p_reviewed and source.reviewed_at is null then
      raise check_violation using message='Confirm the source access and reuse conditions before enabling imports.';
    end if;
    update public.directory_sources set reviewed_at=coalesce(reviewed_at,now()) where id=p_source_id;
  end if;
  if p_action not in ('pause','resume','refresh','remove') then raise check_violation using message='Choose a valid source action.';end if;
  result=public.manage_directory_source(p_action,p_source_id);
  -- Invalidate any in-flight snapshot after pause, resume or removal.
  if p_action<>'refresh' then update public.directory_sources set configuration_revision=configuration_revision+1 where id=p_source_id;end if;
  insert into public.directory_source_events(source_id,actor_id,action) values(p_source_id,p_actor,p_action);
  return result;
end $$;
create or replace function public.attach_job_url_submission(p_id bigint,p_token uuid,p_preview jsonb,p_configuration jsonb,p_source_id bigint default null) returns bigint
language plpgsql security invoker set search_path='' as $$
declare s public.job_url_submissions; source public.directory_sources; linked bigint;
begin
 perform pg_advisory_xact_lock(742091);
 select * into s from public.job_url_submissions where id=p_id and lease_token=p_token and status='checking' for update;
 if not found then return null;end if;
 if not private.directory_source_verified(p_preview) then raise check_violation using message='Check the source before attaching it.';end if;
 select * into source from public.directory_sources where removed_at is null and (feed_url=s.url or id=p_source_id) order by id limit 1;
 if source.id is not null then linked=source.id;
 else
  linked=public.save_directory_source(s.url,s.organisation,p_configuration,'Public URL submission. Access and reuse review required.');
  perform public.record_directory_source_check(linked,1,p_preview);
 end if;
 update public.job_url_submissions set source_id=linked,status='ready',issue=null,lease_token=null,lease_until=null,updated_at=now() where id=p_id;
 return linked;
end $$;
create or replace function public.accept_checked_job_submission(
 p_id bigint,p_source_id bigint,p_revision integer,p_checked_at text,p_new_source boolean
) returns boolean language plpgsql security invoker set search_path='' as $$
declare s public.job_url_submissions; source public.directory_sources;
begin
 perform pg_advisory_xact_lock(742091);
 select * into s from public.job_url_submissions where id=p_id for update;
 if not found or s.status<>'ready' or s.source_id is distinct from p_source_id then return false;end if;
 select * into source from public.directory_sources where id=p_source_id and removed_at is null for update;
 if not found or source.configuration_revision<>p_revision
  or not private.directory_source_verified(source.check_result)
  or source.check_result->>'checkedAt' is distinct from p_checked_at
  or source.checked_at is null or source.checked_at<now()-interval '10 minutes'
 then return false;end if;
 if not source.enabled and (not p_new_source or source.reviewed_at is not null
  or exists(select 1 from public.directory_source_events where source_id=p_source_id and action in ('pause','remove')))
 then return false;end if;
 perform public.review_job_url_submission(p_id,'approve',null,true);
 update public.directory_source_events
 set detail=jsonb_build_object('submission_id',p_id,'automatic',true,'checks','verified public recruitment source; crawl and reuse policies checked')
 where id=(select max(id) from public.directory_source_events where source_id=p_source_id and action='resume');
 return true;
end $$;
create or replace function public.import_directory_source(
 p_source_id bigint,p_revision integer,p_items jsonb,p_check jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare source public.directory_sources; result jsonb; snapshot jsonb; adaptive boolean; complete boolean;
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
 snapshot=p_items;
 if adaptive then
  if jsonb_array_length(p_check#>'{adaptive,seenIds}')>1500 or jsonb_array_length(p_check#>'{adaptive,queue}')>1500 then
   raise check_violation using message='The discovery checkpoint exceeds its budget.';
  end if;
  if complete and (jsonb_array_length(p_check#>'{adaptive,queue}')<>0 or jsonb_array_length(p_check#>'{adaptive,issues}')<>0) then
   raise check_violation using message='An incomplete discovery cannot withdraw existing listings.';
  end if;
  -- Preserve all previously present occurrences until the entire discovery completes.
  -- At completion, retain only IDs positively observed during this discovery cycle.
  select coalesce(jsonb_agg(payload),'[]'::jsonb) into snapshot from (
   select value as payload from jsonb_array_elements(p_items)
   union all
   select l.payload from public.directory_source_jobs l where l.source_id=p_source_id
    and (case when complete then (p_check#>'{adaptive,seenIds}') ? l.external_id else l.is_present end)
    and not exists(select 1 from jsonb_array_elements(p_items) i where i->>'feed_id'=l.external_id)
  ) combined;
  p_check=p_check||jsonb_build_object('checkpoint',true,'discoveredCount',jsonb_array_length(p_check#>'{adaptive,seenIds}'));
 end if;
 if complete and jsonb_array_length(snapshot)=0 and source.last_seen_count>0 and
  (source.check_result->>'count' is distinct from '0' or source.checked_at>now()-interval '10 minutes') then
  perform public.record_directory_source_check(p_source_id,p_revision,p_check);
  update public.directory_sources set next_feed_at=now()+interval '15 minutes' where id=p_source_id;
  return jsonb_build_object('seen',0,'changed',0,'awaiting_empty_confirmation',true);
 end if;
 result=public.import_directory_feed(p_source_id,source.feed_url,snapshot);
 if complete and adaptive then p_check=p_check||jsonb_build_object('count',jsonb_array_length(snapshot));end if;
 update public.directory_sources set check_result=p_check,checked_at=now(),
  next_feed_at=case when not complete and jsonb_array_length(p_check#>'{adaptive,queue}')>0 then now()+interval '1 minute'
    when not complete then now()+interval '15 minutes'
    else now()+make_interval(hours=>coalesce((configuration->>'intervalHours')::integer,12)) end,
  last_error=case when not complete and jsonb_array_length(p_check#>'{adaptive,issues}')>0 then left(p_check->>'message',800) else null end
 where id=p_source_id;
 insert into public.directory_source_events(source_id,action,detail) values(p_source_id,'imported',p_check||result);
 return result||jsonb_build_object('seen',jsonb_array_length(p_items),'complete',complete);
end $$;

-- The route's 300-second bound must expire before its exclusive lease.
create or replace function public.claim_directory_run(p_force boolean default false) returns boolean language plpgsql security definer set search_path='' as $$
begin
 update public.directory_settings set running_until=now()+interval '5 minutes 15 seconds'
 where id and (enabled or p_force) and (running_until is null or running_until<now())
 and (p_force or next_feed_at<=now() or exists(select 1 from public.directory_jobs where is_active and processed_hash is distinct from feed_hash));
 return found;
end $$;

create or replace function public.directory_pending_source_jobs() returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(j)||jsonb_build_object(
   'feed_text',l.payload->>'feed_text',
   'participation_fee',l.payload->>'participation_fee',
   'source_content_kind',coalesce(l.payload->>'source_content_kind','feed')
 ) order by j.first_seen_at,j.id),'[]'::jsonb)
 from (
   select * from public.directory_jobs where is_active and merged_into is null
    and (processed_hash is distinct from feed_hash or (attributes_version<1 and coalesce(closes_at,posted_at+interval '30 days')>now()))
   order by first_seen_at,id limit 20
 ) j join public.directory_source_jobs l on l.source_id=j.primary_source_id and l.external_id=j.primary_external_id
$$;

-- Keep the existing schedules; let bounded browser discovery return its result.
do $setup$ declare task record; begin
 if exists(select 1 from pg_namespace where nspname='cron') then
  for task in select jobname,schedule,command from cron.job
   where active and jobname in ('wildjobs-url-submissions','wildjobs-directory-feed') loop
   perform cron.schedule(task.jobname,task.schedule,regexp_replace(task.command,'timeout_milliseconds\s*:=\s*150000','timeout_milliseconds:=300000','g'));
  end loop;
 end if;
end $setup$;
