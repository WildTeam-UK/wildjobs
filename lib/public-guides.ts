import "server-only";
import { cache } from "react";
import { connection } from "next/server";
import { createPublicClient } from "./supabase/public";
import { getPublicRoleAliases, guideSchemaUnavailable } from "./public-career-roles";
import { guideWindowStart, buildGuideMarket, type GuideJob } from "./guide-market";
import { validateGuideContent } from "./guide-content";
import { getGuideCatalog } from "./guide-catalog";
import { cachePublicData, PUBLIC_DATA_PAGE_SIZE } from "./public-data-cache";

// Cache only publication metadata; researched content stays in bounded catalogue pages.
const loadPublicationIndex = cachePublicData("guide-index-v2", async () => {
  const rows = [];
  for (let from = 0; ; from += 200) {
    const result = await createPublicClient()
      .from("career_guide_revisions")
      .select("guide_slug,reviewed_at")
      .eq("status", "published")
      .order("guide_slug")
      .range(from, from + 199);
    if (guideSchemaUnavailable(result.error)) return [];
    if (result.error) throw new Error("The reviewed guide index could not be loaded.");
    rows.push(...result.data);
    if (result.data.length < 200) return rows;
  }
});
export const getReviewedGuideIndex = cache(async () => {
  await connection();
  const [guideCatalog, rows] = await Promise.all([getGuideCatalog(), loadPublicationIndex()]);
  const published = new Map(rows.map((revision) => [revision.guide_slug, revision]));
  return guideCatalog.flatMap((guide) => {
    const revision = published.get(guide.slug);
    return revision ? [{ guide, reviewedAt: revision.reviewed_at }] : [];
  });
});

async function loadGuideJobPage(from: number, fullArchive = false) {
  // History is canonical vacancies, not source copies. Expired adverts stay in the
  // sample; only the live widget applies the directory's expiry rule.
  let query = createPublicClient()
    .from("directory_jobs")
    .select(
      "id,title,organisation_name,source_url,source_name,sector_slugs,feed_text,salary_text,country_code,hours_type,engagement_type,posted_at,first_seen_at,closes_at,is_active,merged_into,feed_hash,salary_full_time_evidence,salary_evidence_hash",
    )
    .is("merged_into", null);
  if (!fullArchive)
    query = query.or(
      `posted_at.gte.${guideWindowStart(new Date())},and(is_active.eq.true,closes_at.gt.${new Date().toISOString()})`,
    );
  const result = await query.order("id").range(from, from + PUBLIC_DATA_PAGE_SIZE - 1);
  if (result.error) throw new Error("Guide evidence could not be loaded.");
  return result.data;
}

const getGuideJobPage = cachePublicData("guide-jobs", loadGuideJobPage);

async function collectGuideJobs(load: typeof loadGuideJobPage) {
  const jobs: GuideJob[] = [];
  for (let from = 0; ; from += PUBLIC_DATA_PAGE_SIZE) {
    const data = await load(from);
    jobs.push(...data);
    if (data.length < PUBLIC_DATA_PAGE_SIZE) return jobs;
  }
}

// Approval and automation must check current evidence, never a public snapshot.
export async function getFreshGuideJobs() {
  return collectGuideJobs((from) => loadGuideJobPage(from, true));
}

export const getGuideJobs = cache(async () => {
  await connection();
  return collectGuideJobs(getGuideJobPage);
});

const getPublishedGuide = cachePublicData("published-guide", async (slug: string) => {
  const result = await createPublicClient()
    .from("career_guide_revisions")
    .select("content,reviewed_at,created_at")
    .eq("guide_slug", slug)
    .eq("status", "published")
    .maybeSingle();
  if (result.error && !guideSchemaUnavailable(result.error))
    throw new Error("The reviewed guide could not be loaded.");
  return {
    content: result.data ? validateGuideContent(result.data.content) : null,
    reviewedAt: result.data?.reviewed_at ?? null,
    schemaReady: !guideSchemaUnavailable(result.error),
  };
});

export const getGuideData = cache(async (slug: string) => {
  const definition = (await getGuideCatalog()).find((g) => g.slug === slug);
  if (!definition) throw new Error("Unknown guide.");
  const [jobs, roles, published] = await Promise.all([
    getGuideJobs(),
    getPublicRoleAliases(),
    getPublishedGuide(slug),
  ]);
  const guide = published.content ?? definition;
  if (
    guide.slug !== definition.slug ||
    guide.kind !== definition.kind ||
    guide.matchSlug !== definition.matchSlug
  )
    throw new Error("Guide identity does not match its route.");
  return {
    guide,
    market: buildGuideMarket(jobs, guide, roles.aliases),
    isDraft: !published.content,
    reviewedAt: published.reviewedAt,
    schemaReady: roles.schemaReady && published.schemaReady,
  };
});
