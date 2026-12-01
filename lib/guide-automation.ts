import "server-only";
import { createHash } from "node:crypto";
import { createTrustedClient } from "./supabase/trusted";
import { guideCatalog } from "./guide-content";
import { roleMatchingVersion } from "./career-role-matching";
import { autoPublishEligibleGuides, guideWorkspace } from "./guide-workflow";
import { expandCareerGuides, researchCareerGuide } from "./guide-expansion";
import { isCareerRoleSlug } from "./career-role-catalog";
import { guideMatches } from "./guide-market";
import { maintainGuideDiscovery } from "./guide-discovery-backlog";
import type { Json } from "./supabase/database.types";

// Code/catalogue changes and daily window/source ageing must also trigger maintenance.
const catalogueHash = createHash("sha256")
  .update(JSON.stringify({ version: 14, guideCatalog, roleMatchingVersion }))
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
    let backlog: Record<string, unknown> = { status: "not_due" };
    if (discover) {
      // Resume the complete durable backlog, rather than rediscovering a top subset.
      try {
        backlog = await maintainGuideDiscovery(workspace);
      } catch (error) {
        console.warn("Career guide research deferred", {
          name: error instanceof Error ? error.name : "unknown",
          status: typeof error === "object" && error !== null && "status" in error ? error.status : null,
        });
        // Preserve pending progress so a transient classification error cannot
        // falsely mark the archive complete for a day.
        backlog = {
          status: "research_deferred",
          taxonomy_pending: true,
          reason:
            error instanceof Error && !("status" in error)
              ? error.message.slice(0, 400)
              : "Occupation assessment provider request failed",
        };
      }
    }
    result = {
      status: "complete",
      published: publication.published,
      deferred: publication.deferred,
      backlog: backlog as Json,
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
export async function previewCareerResearch(slug: string) {
  // Known published occupations only. This source/research check can run while
  // the Data API is unavailable, using the existing server-side provider setup.
  const labels: Record<string, string> = {
    "crew-leader": "Conservation Crew Leader",
    "programme-manager": "Programme Manager",
  };
  const label = labels[slug];
  if (!label) return { status: "unknown_career" };
  return researchCareerGuide({ slug, label, titles: [label] }, { includeRejectedContent: true });
}

// Manual publication for the two requested correction editions. This never
// claims the general worker, discovers occupations or publishes other guides.
export async function publishReviewedCareerGuide(slug: string) {
  if (!["crew-leader", "programme-manager"].includes(slug)) return { status: "unknown_career" };
  const workspace = await guideWorkspace(true);
  const guide = workspace.catalogue.find((g) => g.slug === slug && g.kind === "career");
  if (!guide || guide.version < 3) return { status: "correction_not_ready", slug };
  const publication = await autoPublishEligibleGuides({ ...workspace, catalogue: [guide] });
  return {
    status: publication.published
      ? "published"
      : publication.deferred.length
        ? "publication_deferred"
        : "unchanged",
    slug,
    ...publication,
  };
}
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
