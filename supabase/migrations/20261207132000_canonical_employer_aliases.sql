select pg_catalog.pg_advisory_xact_lock(742091);

-- Use a parenthesised full employer name only when its initials verify the
-- supplied acronym. Regional qualifiers and unrelated parentheses stay distinct.
create or replace function private.directory_org(value text) returns text
language sql immutable set search_path='' as $$
 with parts as (
  select pg_catalog.regexp_match(coalesce(value,''),'^\s*([^()]+)\s*\(([^()]+)\)\s*$') p
 ), names as (
  select private.directory_normalise(p[1]) prefix,private.directory_normalise(p[2]) expanded from parts
 ), initials as (
  select *,
   (select pg_catalog.string_agg(left(word,1),'' order by ordinal) from pg_catalog.regexp_split_to_table(expanded,' +') with ordinality words(word,ordinal) where word not in ('','the','and','of','for')) expanded_initials,
   (select pg_catalog.string_agg(left(word,1),'' order by ordinal) from pg_catalog.regexp_split_to_table(prefix,' +') with ordinality words(word,ordinal) where word not in ('','the','and','of','for')) prefix_initials
  from names
 ) select pg_catalog.regexp_replace(pg_catalog.regexp_replace(
  case when expanded like '% %' and length(split_part(prefix,' ',1))>=2 and split_part(prefix,' ',1)=expanded_initials then expanded
   when prefix like '% %' and length(expanded)>=2 and expanded=prefix_initials then prefix
   else private.directory_normalise(value) end,
  '^the ',''),' (limited|ltd|plc|cio|cic|llp)$','') from initials
$$;

-- Public feeds can round the same deadline to different clock times. The unique
-- dated match still requires the same employer, title, compatible location and
-- country, and rejects distinct requisitions from the same source.
create or replace function private.directory_find_job(p jsonb,exclude_id bigint default null)
returns bigint language sql stable set search_path='' as $$
 select coalesce((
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
update public.directory_jobs j set identity_key=private.directory_identity(to_jsonb(j)) where merged_into is null and identity_key is distinct from private.directory_identity(to_jsonb(j));
