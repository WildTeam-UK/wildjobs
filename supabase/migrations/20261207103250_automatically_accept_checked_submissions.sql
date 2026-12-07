-- Only the trusted URL-check worker can hand a complete source to the importer.
-- Staff-paused sources and changes made during a check must never be resumed.
create function public.accept_checked_job_submission(
 p_id bigint,p_source_id bigint,p_revision integer,p_checked_at text,p_new_source boolean
) returns boolean language plpgsql security invoker set search_path='' as $$
declare s public.job_url_submissions; source public.directory_sources;
begin
 perform pg_advisory_xact_lock(742091);
 select * into s from public.job_url_submissions where id=p_id for update;
 if not found or s.status<>'ready' or s.source_id is distinct from p_source_id then return false;end if;
 select * into source from public.directory_sources where id=p_source_id and removed_at is null for update;
 if not found or source.configuration_revision<>p_revision
  or source.check_result->>'complete' is distinct from 'true'
  or source.check_result->>'checkedAt' is distinct from p_checked_at
  or source.checked_at is null or source.checked_at<now()-interval '10 minutes'
 then return false;end if;
 if not source.enabled and (not p_new_source or source.reviewed_at is not null
  or exists(select 1 from public.directory_source_events where source_id=p_source_id and action in ('pause','remove')))
 then return false;end if;
 perform public.review_job_url_submission(p_id,'approve',null,true);
 update public.directory_source_events
 set detail=jsonb_build_object('submission_id',p_id,'automatic',true,'checks','complete public source; crawl and reuse policies checked')
 where id=(select max(id) from public.directory_source_events where source_id=p_source_id and action='resume');
 return true;
end $$;
revoke all on function public.accept_checked_job_submission(bigint,bigint,integer,text,boolean) from public,anon,authenticated;
grant execute on function public.accept_checked_job_submission(bigint,bigint,integer,text,boolean) to service_role;
