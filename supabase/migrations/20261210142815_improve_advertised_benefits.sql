-- Preserve every explicitly advertised category; the existing private evidence
-- and source-hash format remain unchanged. No new benefit categories are added.
alter table public.directory_jobs drop constraint directory_benefit_terms_valid;
alter table public.directory_jobs add constraint directory_benefit_terms_valid
 check(cardinality(benefit_slugs)<=15 and benefit_slugs <@ array['flexible-working','paid-leave','pension','health-cover','wellbeing-support','training-development','family-leave','paid-sick-leave','life-assurance','travel-support','relocation-support','visa-support','accommodation','employee-discounts','bonus-scheme']::text[]);
