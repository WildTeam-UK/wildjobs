-- Preserve live adverts that age out of a publisher's recent-items feed.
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
    and not exists(select 1 from jsonb_array_elements(p_items) i where i->>'feed_id'=l.external_id)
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

