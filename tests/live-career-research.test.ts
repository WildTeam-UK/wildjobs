import { it, expect, vi } from "vitest";
import { writeFile } from "node:fs/promises";
vi.mock("server-only", () => ({}));
import { researchCareerGuide } from "../lib/guide-expansion";
// Opt-in only: uses the existing real provider and public source fetcher, never
// inserts families/revisions, changes aliases, publishes or claims automation.
for (const family of [
  {
    slug: "crew-leader",
    label: "Conservation crew leader",
    titles: ["Conservation Crew Leader", "Field Crew Leader"],
  },
  {
    slug: "programme-manager",
    label: "Programme Manager",
    titles: ["Conservation Programme Manager", "Programme Manager"],
  },
]) {
  it.skipIf(process.env.WILDJOBS_LIVE_CAREER_CHECK !== "1")(
    `researches direct evidence and comprehensive prose for ${family.slug}`,
    async () => {
      const result = await researchCareerGuide(family, { includeRejectedContent: true });
      await writeFile(`/private/tmp/wildjobs-live-${family.slug}.json`, JSON.stringify(result, null, 2));
      console.info("Live career research", {
        slug: family.slug,
        status: result.status,
        verifiedFacts: result.verifiedFacts,
        directFacts: result.verifiedDirectFacts,
        issues: "reviewIssues" in result ? result.reviewIssues : undefined,
      });
      expect(result.status).toBe("ready");
      expect(result.editorialReview?.comprehensive).toBe(true);
    },
    300000,
  );
}
