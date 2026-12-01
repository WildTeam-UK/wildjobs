-- Approved public URL intake. Contact information and checks remain server-only.
alter table public.directory_sources add column submission_priority timestamptz;
create table public.job_url_submissions (
 id bigint generated always as identity primary key,
 url text not null check(length(url) between 8 and 2048 and url ~ '^https?://'),
 url_key text not null check(length(url_key)<=2048),
 organisation text not null check(length(organisation) between 2 and 160),
 email text check(length(email)<=254),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), resolved_at timestamptz,
 status text not null default 'received' check(status in ('received','checking','ready','needs_review','approved','declined')),
 source_id bigint references public.directory_sources(id), issue text check(length(issue)<=800),
 lease_token uuid, lease_until timestamptz, rate_key text,
 subscribe boolean not null default false, consent_version text, consent_at timestamptz,
 brevo_status text not null default 'not_requested' check(brevo_status in ('not_requested','pending','synced','suppressed')),
 brevo_attempts integer not null default 0, brevo_next_at timestamptz not null default now(), brevo_error text,
 constraint submission_consent_present check(not subscribe or (consent_at is not null and consent_version is not null)),
 constraint submission_subscription_opted_in check(brevo_status='not_requested' or subscribe)
);
create index job_url_submissions_pending on public.job_url_submissions(status,created_at);
create index job_url_submissions_source on public.job_url_submissions(source_id);
create index job_url_submissions_rate on public.job_url_submissions(rate_key,created_at);
create index job_url_submissions_email on public.job_url_submissions(email,created_at);
create index job_url_submissions_url on public.job_url_submissions(url_key,created_at);
create index job_url_submissions_brevo on public.job_url_submissions(brevo_next_at) where brevo_status='pending';
alter table public.job_url_submissions enable row level security;
revoke all on public.job_url_submissions from public,anon,authenticated;
grant all on public.job_url_submissions to service_role;
grant usage,select on sequence public.job_url_submissions_id_seq to service_role;

create function public.receive_job_url_submission(p_url text,p_url_key text,p_organisation text,p_email text,p_rate_key text,p_subscribe boolean)
returns bigint language plpgsql security invoker set search_path='' as $$
declare result bigint;
begin
 perform pg_advisory_xact_lock(742092);
 if p_email is null or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(p_email)>254 or p_rate_key is null or p_rate_key !~ '^[a-f0-9]{64}$' then
  raise check_violation using message='Provide valid submission details.';
 end if;
 select id into result from public.job_url_submissions where email=lower(trim(p_email)) and url_key=p_url_key and created_at>now()-interval '1 day' order by id desc limit 1;
 if result is not null then
  if p_subscribe then update public.job_url_submissions set subscribe=true,consent_version='wildjobs-jobs-email-v1',consent_at=coalesce(consent_at,now()),brevo_status=case when brevo_status='not_requested' then 'pending' else brevo_status end where id=result; end if;
  return result;
 end if;
 if (select count(*) from public.job_url_submissions where rate_key=p_rate_key and created_at>now()-interval '1 hour')>=10
 or (select count(*) from public.job_url_submissions where email=lower(trim(p_email)) and created_at>now()-interval '1 hour')>=10
 or (select count(*) from public.job_url_submissions where created_at>now()-interval '1 hour')>=300 then
  raise exception 'Submission rate limit reached.';
 end if;
 insert into public.job_url_submissions(url,url_key,organisation,email,rate_key,subscribe,consent_version,consent_at,brevo_status)
 values(p_url,p_url_key,trim(p_organisation),lower(trim(p_email)),p_rate_key,p_subscribe,
 case when p_subscribe then 'wildjobs-jobs-email-v1' end,case when p_subscribe then now() end,case when p_subscribe then 'pending' else 'not_requested' end) returning id into result;
 return result;
end $$;

create function public.claim_job_url_submission(p_id bigint default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result public.job_url_submissions;
begin
 with picked as (
 select id from public.job_url_submissions where (p_id is null or id=p_id) and (status='received' or (status='checking' and lease_until<now())) order by created_at,id for update skip locked limit 1
 ) update public.job_url_submissions s set status='checking',lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',updated_at=now() from picked where s.id=picked.id returning s.* into result;
 return case when result.id is null then null else to_jsonb(result) end;
end $$;

create function public.attach_job_url_submission(p_id bigint,p_token uuid,p_preview jsonb,p_configuration jsonb,p_source_id bigint default null) returns bigint
language plpgsql security invoker set search_path='' as $$
declare s public.job_url_submissions; source public.directory_sources; linked bigint;
begin
 perform pg_advisory_xact_lock(742091);
 select * into s from public.job_url_submissions where id=p_id and lease_token=p_token and status='checking' for update;
 if not found then return null;end if;
 if p_preview->>'complete' is distinct from 'true' then raise check_violation using message='Check the source before attaching it.';end if;
 select * into source from public.directory_sources where removed_at is null and (feed_url=s.url or id=p_source_id) order by id limit 1;
 if source.id is not null then linked=source.id;
 else
  linked=public.save_directory_source(s.url,s.organisation,p_configuration,'Public URL submission. Access and reuse review required.');
  perform public.record_directory_source_check(linked,1,p_preview);
 end if;
 update public.job_url_submissions set source_id=linked,status='ready',issue=null,lease_token=null,lease_until=null,updated_at=now() where id=p_id;
 return linked;
end $$;

create function public.review_job_url_submission(p_id bigint,p_action text,p_actor uuid,p_reviewed boolean default false) returns bigint
language plpgsql security invoker set search_path='' as $$
declare s public.job_url_submissions; source public.directory_sources; r record;
begin
 perform pg_advisory_xact_lock(742091);
 select * into s from public.job_url_submissions where id=p_id for update;
 if not found then raise no_data_found using message='Submission not found.';end if;
 if p_action='retry' and s.status<>'approved' then
  update public.job_url_submissions set status='received',issue=null,lease_token=null,lease_until=null,updated_at=now(),resolved_at=null where id=p_id;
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

create function public.claim_job_submission_subscription() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result public.job_url_submissions;
begin
 with picked as (select id from public.job_url_submissions where subscribe and email is not null and brevo_status='pending' and brevo_next_at<=now() order by brevo_next_at,id for update skip locked limit 1)
 update public.job_url_submissions s set brevo_attempts=brevo_attempts+1,brevo_next_at=now()+interval '10 minutes' from picked where s.id=picked.id returning s.* into result;
 return case when result.id is null then null else to_jsonb(result) end;
end $$;
create function public.finish_job_submission_subscription(p_id bigint,p_attempt integer,p_status text,p_error text default null) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if p_status not in ('synced','suppressed','pending') then raise check_violation;end if;
 update public.job_url_submissions set brevo_status=p_status,brevo_error=left(p_error,300),brevo_next_at=now()+interval '1 hour'
 where id=p_id and brevo_attempts=p_attempt and brevo_status='pending';
 return found;
end $$;
create function public.retain_job_url_submissions() returns void language plpgsql security invoker set search_path='' as $$
begin
 update public.job_url_submissions set rate_key=null where rate_key is not null and created_at<now()-interval '1 day';
 update public.job_url_submissions set email=null,brevo_status=case when brevo_status='pending' then 'suppressed' else brevo_status end,brevo_error=null
 where email is not null and resolved_at<now()-interval '90 days';
end $$;

revoke all on function public.receive_job_url_submission(text,text,text,text,text,boolean),public.claim_job_url_submission(bigint),public.attach_job_url_submission(bigint,uuid,jsonb,jsonb,bigint),public.review_job_url_submission(bigint,text,uuid,boolean),public.claim_job_submission_subscription(),public.finish_job_submission_subscription(bigint,integer,text,text),public.retain_job_url_submissions() from public,anon,authenticated;
grant execute on function public.receive_job_url_submission(text,text,text,text,text,boolean),public.claim_job_url_submission(bigint),public.attach_job_url_submission(bigint,uuid,jsonb,jsonb,bigint),public.review_job_url_submission(bigint,text,uuid,boolean),public.claim_job_submission_subscription(),public.finish_job_submission_subscription(bigint,integer,text,text),public.retain_job_url_submissions() to service_role;

-- Prefer verified submissions while keeping canonical IDs and fallback sources.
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



-- Reuse the existing automation secret; invoke Vercel only while work is due.
create function private.hold_failed_url_submissions() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.last_error is not null or new.removed_at is not null then
  update public.job_url_submissions set status='needs_review',resolved_at=null,updated_at=now(),
   issue=left(case when new.removed_at is not null then 'The source was removed. Review this submission.' else 'Import needs attention: '||new.last_error end,800)
  where source_id=new.id and status='approved';
 end if;
 return new;
end $$;
revoke all on function private.hold_failed_url_submissions() from public,anon,authenticated;
grant execute on function private.hold_failed_url_submissions() to service_role;
create trigger directory_source_submission_failure after update of last_error,removed_at on public.directory_sources
for each row execute function private.hold_failed_url_submissions();

do $setup$ begin
 if exists(select 1 from pg_namespace where nspname='cron') then
  perform cron.schedule('wildjobs-url-submissions','*/5 * * * *',$task$
   select net.http_post(
    url:='https://jobs.wildteam.org.uk/api/automation/submissions',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||decrypted_secret),
    body:='{}'::jsonb,timeout_milliseconds:=150000
   ) from vault.decrypted_secrets
   where name='wildjobs_automation_secret' and decrypted_secret<>''
   and exists(select 1 from public.job_url_submissions where status='received' or (status='checking' and lease_until<now()) or (brevo_status='pending' and brevo_next_at<=now() and email is not null))
   order by created_at desc limit 1;
  $task$);
  perform cron.schedule('wildjobs-submission-retention','23 3 * * *','select public.retain_job_url_submissions();');
 end if;
end $setup$;
