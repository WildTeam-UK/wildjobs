-- Refresh only incoming and previously present jobs, rather than all source history.
-- Previously absent occurrences cannot change the current snapshot.
create or replace function public.import_directory_feed(p_source_id bigint,p_feed_url text,p_items jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare source public.directory_sources; item jsonb; previous public.directory_source_jobs; card_id bigint; changed integer=0; r record; affected bigint[];
begin
 -- Serialises source edits/imports and all merges without a second scheduler or queue.
 perform pg_advisory_xact_lock(742091);
 select * into source from public.directory_sources where id=p_source_id for update;
 if not found or source.removed_at is not null or not source.enabled or source.feed_url<>p_feed_url then return jsonb_build_object('seen',0,'changed',0); end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>5000 then raise exception 'Invalid feed items'; end if;
 select coalesce(array_agg(distinct job_id),'{}'::bigint[]) into affected from public.directory_source_jobs where source_id=p_source_id and is_present;
 update public.directory_source_jobs set is_present=false where source_id=p_source_id and is_present;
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
  affected=array_append(affected,card_id);
  insert into public.directory_source_jobs(source_id,external_id,job_id,content_hash,payload,is_present,last_seen_at)
   values(p_source_id,item->>'feed_id',card_id,item->>'feed_hash',item,true,now())
   on conflict(source_id,external_id) do update set content_hash=excluded.content_hash,
   payload=case when public.directory_source_jobs.content_hash=excluded.content_hash then public.directory_source_jobs.payload||jsonb_build_object('source_observed_at',excluded.payload->'source_observed_at') else excluded.payload||jsonb_build_object('posted_at',least((public.directory_source_jobs.payload->>'posted_at')::timestamptz,(excluded.payload->>'posted_at')::timestamptz),'closes_at',coalesce(excluded.payload->'closes_at',public.directory_source_jobs.payload->'closes_at')) end,
   is_present=true,last_seen_at=now();
 end loop;
 for r in select distinct unnest(affected) as job_id loop perform private.refresh_directory_job(r.job_id);end loop;
 update public.directory_sources set last_feed_at=now(),next_feed_at=now()+interval '1 hour',last_error=null,last_seen_count=jsonb_array_length(p_items) where id=p_source_id;
 return jsonb_build_object('seen',jsonb_array_length(p_items),'changed',changed);
end $$;
