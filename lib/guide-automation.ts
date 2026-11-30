import "server-only";
import { createHash } from "node:crypto";
import { createTrustedClient } from "./supabase/trusted";
import { guideCatalog } from "./guide-content";
import { roleMatchingVersion } from "./career-role-matching";
import { autoPublishEligibleGuides, guideWorkspace } from "./guide-workflow";
import { expandCareerGuides, researchCareerGuide } from "./guide-expansion";
import { isCareerRoleSlug } from "./career-role-catalog";
import { guideMatches } from "./guide-market";
import type { Json } from "./supabase/database.types";

// Code/catalogue changes and daily window/source ageing must also trigger maintenance.
const catalogueHash = createHash("sha256")
  .update(JSON.stringify({ version: 10, guideCatalog, roleMatchingVersion }))
  .digest("hex");
export async function runGuideAutomation() {
  const db = createTrustedClient();
  const claimed = await db.rpc("claim_directory_guide_refresh", { p_catalogue_hash: catalogueHash });
  if (claimed.error) throw new Error("Guide maintenance could not be claimed.");
  if (!claimed.data) {
    console.info("Guide maintenance", { status: "unchanged" });
    return { status: "unchanged" };
  }
  const { lease, discover } = claimed.data as { lease: string; discover: boolean };
  let result: Record<string, Json> = { status: "retry" };
  try {
    const workspace = await guideWorkspace(true);
    if (!workspace.schemaReady) throw new Error("Guide evidence storage is unavailable.");
    const publication = await autoPublishEligibleGuides(workspace);
    let expansion: Awaited<ReturnType<typeof expandCareerGuides>> = { status: "not_due" };
    if (discover) {
      // A failed web/research attempt must not rerun at every feed or hourly check.
      try {
        expansion = await expandCareerGuides(workspace);
      } catch (error) {
        console.warn("Career guide research deferred", {
          name: error instanceof Error ? error.name : "unknown",
          status: typeof error === "object" && error !== null && "status" in error ? error.status : null,
        });
        expansion = { status: "research_deferred" };
      }
    }
    result = {
      status: "complete",
      published: publication.published,
      deferred: publication.deferred,
      expansion: expansion as Json,
    };
    console.info("Guide maintenance", result);
  } catch (error) {
    await db.rpc("finish_directory_guide_refresh", { p_lease: lease, p_success: false, p_result: result });
    throw error;
  }
  {
    const finished = await db.rpc("finish_directory_guide_refresh", {
      p_lease: lease,
      p_success: true,
      p_result: result,
    });
    if (finished.error || !finished.data)
      throw new Error("Guide maintenance completion could not be recorded.");
  }
  return result;
}

// Authenticated manual verification exercises the actual external model and source fetches.
// It cannot insert families/revisions, change aliases, invalidate caches or publish.
export async function previewCareerGuide(slug: string) {
  const workspace = await guideWorkspace(true);
  const guide = workspace.catalogue.find((g) => g.slug === slug && g.kind === "career");
  if (!guide) return { status: "unknown_career" };
  const titles = [
    ...new Set(
      (workspace.jobs ?? [])
        .filter((job) => guideMatches(job, guide, workspace.aliases))
        .map((job) => job.title),
    ),
  ];
  return researchCareerGuide(
    { slug, label: guide.accent, titles: titles.length ? titles.slice(0, 20) : [guide.accent] },
    {
      sourceUrls: guide.sources.map((source) => source.url),
      includeRejectedContent: true,
    },
  );
}

// Replay a previously discovered occupation with its REAL evidence as if it were new.
// Only the in-memory snapshot changes; the dry-run expansion has no persistence path.
export async function replayCareerGuideExpansion(slug: string) {
  const workspace = await guideWorkspace(true);
  const guide = workspace.catalogue.find((g) => g.slug === slug && g.kind === "career");
  if (!guide || isCareerRoleSlug(slug)) return { status: "unsupported_replay" };
  return expandCareerGuides(
    {
      ...workspace,
      catalogue: workspace.catalogue.filter((g) => g.slug !== slug),
      jobs: workspace.jobs.filter((job) => guideMatches(job, guide, workspace.aliases)),
      aliases: workspace.aliases.filter((alias) => alias.role_slug !== slug),
      revisions: workspace.revisions.filter((revision) => revision.guide_slug !== slug),
    },
    { dryRun: true },
  );
}
