create function public.get_career_guide_discovery_progress() returns jsonb
 language sql stable security invoker set search_path='' as $$
 select coalesce(last_result->'backlog','{}'::jsonb) from private.directory_guide_automation where id
 $$;
revoke all on function public.get_career_guide_discovery_progress() from public,anon,authenticated;
grant execute on function public.get_career_guide_discovery_progress() to service_role;

create or replace function public.claim_directory_guide_refresh(p_catalogue_hash text) returns jsonb
 language plpgsql security invoker set search_path='' as $$
declare state private.directory_guide_automation; fingerprint text; lease uuid; pending boolean;
begin
 if p_catalogue_hash is null or p_catalogue_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid catalogue fingerprint';end if;
 select * into state from private.directory_guide_automation where id for update;
 if state.lease_until>now() then return null;end if;
 fingerprint=private.directory_guide_input_hash(p_catalogue_hash);
 pending=coalesce((state.last_result->'backlog'->>'unassessed')::integer,0)>0 or coalesce((state.last_result->'backlog'->>'taxonomy_pending')::boolean,false) or exists(
  select 1 from public.career_guide_backlog where status in ('eligible','deferred') and next_attempt_at<=now()
 );
 if fingerprint=state.completed_hash and not pending and state.discovery_at>now()-interval '24 hours' then return null;end if;
 lease=gen_random_uuid();
 update private.directory_guide_automation set lease_id=lease,lease_until=now()+interval '10 minutes',
 pending_hash=fingerprint,discovery_at=now() where id;
 return jsonb_build_object('lease',lease,'discover',true);
end $$;

