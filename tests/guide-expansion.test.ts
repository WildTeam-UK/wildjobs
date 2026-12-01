import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  parse: vi.fn(),
  lookup: vi.fn(),
  fetch: vi.fn(),
  insert: vi.fn(),
  publish: vi.fn(),
  draft: vi.fn(),
  review: vi.fn(),
  discovery: vi.fn(),
  grouping: vi.fn(),
  factBank: vi.fn(),
  factReview: vi.fn(),
  factRepair: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("openai", () => ({
  default: class {
    responses = { parse: mocks.parse, create: mocks.lookup };
  },
}));
vi.mock("../lib/directory-http", () => ({ fetchPublicResearchPage: mocks.fetch }));
vi.mock("../lib/supabase/trusted", () => ({
  createTrustedClient: () => ({ from: () => ({ insert: mocks.insert }) }),
}));
vi.mock("../lib/guide-workflow", () => ({ autoPublishEligibleGuides: mocks.publish }));
import {
  expandCareerGuides,
  eligibleDiscoveredFamily,
  isGuideResearchUrl,
  guideResearchUrls,
  occupationCohorts,
  researchCareerGuide,
  processCareerGuideCandidate,
} from "../lib/guide-expansion";
it("reviews every title in a large queued family in bounded batches without a hidden title cap", async () => {
  const w = workspace(160);
  w.jobs = w.jobs.map((job, i) => ({
    ...job,
    title: `Ranger area ${i}`,
    posted_at: "2020-01-01",
    is_active: false,
  }));
  mocks.grouping.mockImplementation(() => {
    const request = mocks.parse.mock.calls.at(-1)![0];
    return { supportedTitleIds: JSON.parse(request.input).family.titles.map((t: { id: number }) => t.id) };
  });
  expect(
    await processCareerGuideCandidate(
      w,
      { slug: "ranger", label: "Ranger", titles: w.jobs.map((j) => j.title) },
      Date.now() + 260000,
    ),
  ).toMatchObject({ status: "published", adverts: 160, employers: 2 });
  expect(mocks.grouping).toHaveBeenCalledTimes(2);
  expect(mocks.insert.mock.calls[0][0].title_keys).toHaveLength(160);
});
import { assembleCareerAdvice } from "../lib/career-guide-facts";
import { pilotGuides } from "../lib/guide-content";
import { rangerGuide } from "../lib/ranger-guide-content";
import {
  careerGuideEditorialIssues,
  careerContentFromDraft,
  type ResearchedCareerDraft,
} from "../lib/career-guide-editorial";
import type { guideWorkspace } from "../lib/guide-workflow";
const evidence =
  "A synthetic authoritative source excerpt used only to exercise fetched-evidence validation in this test.";
function comprehensiveDraft(): ResearchedCareerDraft {
  return {
    sections: rangerGuide.sections
      .filter((s) => !s.module)
      .map((section, i) => ({
        topic: section.id as ResearchedCareerDraft["sections"][number]["topic"],
        paragraphs: section.paragraphs.map((p) => ({
          text: p.text,
          kind: p.sources.length ? "fact" : "advice",
          evidence: p.sources.length ? [{ page: (i % 2) + 1, excerpt: evidence }] : [],
        })),
      })),
  };
}
function fixtureResearch() {
  let nextId = 1,
    splits = 0;
  const ids = new Map<string, string[]>();
  const facts = comprehensiveDraft().sections.flatMap((section) =>
    section.paragraphs.flatMap((p) => {
      if (p.kind !== "fact") return [];
      const sentences = p.text.match(/[^.!?]+[.!?]+/g)?.map((s) => s.trim()) ?? [p.text];
      const split =
        splits < 2 &&
        sentences.length > 1 &&
        sentences[0].length >= 40 &&
        sentences.slice(1).join(" ").length >= 40;
      const chunks = split ? [sentences[0], sentences.slice(1).join(" ")] : [p.text];
      if (split) splits++;
      const group = chunks.map((text) => ({
        id: `f${nextId++}`,
        topic: section.topic,
        text,
        evidence: p.evidence,
      }));
      ids.set(
        p.text,
        group.map((f) => f.id),
      );
      return group;
    }),
  );
  return { facts, ids };
}
function selectArticle(draft: ResearchedCareerDraft) {
  return {
    sections: draft.sections.map((s) => ({
      topic: s.topic,
      paragraphs: s.paragraphs
        .filter((p) => p.kind === "advice")
        .slice(0, 2)
        .map((p) => p.text),
    })),
  };
}
const approved = () => ({
  approvedParagraphIds: assembleCareerAdvice(
    selectArticle(comprehensiveDraft()),
    fixtureResearch().facts,
  ).sections.flatMap((s) => s.paragraphs.map((_, i) => `${s.topic}:${i}`)),
  comprehensive: true,
  issues: [],
});
function factDecisions(facts = fixtureResearch().facts, rejected: string[] = [], related: string[] = []) {
  return {
    decisions: facts.map((f) => ({
      id: f.id,
      supported: !rejected.includes(f.id),
      scope: related.includes(f.id) ? "related" : "direct",
      topic: f.topic,
      reason: rejected.includes(f.id)
        ? "Unsupported clause"
        : related.includes(f.id)
          ? "Adjacent role"
          : "Supported",
    })),
  };
}
function workspace(count = 10): Awaited<ReturnType<typeof guideWorkspace>> {
  return {
    schemaReady: true,
    catalogue: [...pilotGuides],
    aliases: [],
    revisions: [],
    jobs: Array.from({ length: count }, (_, id) => ({
      id,
      title: "Ranger",
      organisation_name: `Employer ${id % 2}`,
      source_url: `https://example.invalid/${id}`,
      source_name: "Fixture",
      sector_slugs: ["conservation-wildlife"],
      feed_text: evidence.repeat(3),
      salary_text: "Not stated",
      country_code: "GB",
      hours_type: "Full time",
      engagement_type: "Paid",
      posted_at: "2026-11-01",
      first_seen_at: "2026-11-01",
      closes_at: "2026-12-31",
      is_active: true,
      merged_into: null,
    })),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.discovery.mockReturnValue({ candidates: [{ slug: "ranger", label: "Ranger", titles: ["Ranger"] }] });
  mocks.grouping.mockReturnValue({ supportedTitleIds: [1] });
  mocks.draft.mockImplementation(comprehensiveDraft);
  mocks.review.mockImplementation(approved);
  mocks.factRepair.mockReturnValue({ facts: [] });
  mocks.factBank.mockImplementation(() => ({ facts: fixtureResearch().facts }));
  mocks.factReview.mockImplementation(() => factDecisions());
  mocks.parse.mockImplementation(async (request) => {
    const name = request.text.format.name;
    const output =
      name === "career_family_discovery"
        ? mocks.discovery()
        : name === "career_family_review"
          ? mocks.grouping()
          : name === "career_fact_bank"
            ? mocks.factBank()
            : name === "career_fact_correction"
              ? mocks.factRepair()
              : name === "career_fact_verification"
                ? mocks.factReview()
                : name === "comprehensive_career_advice"
                  ? selectArticle(mocks.draft())
                  : name === "career_editorial_and_evidence_review"
                    ? mocks.review()
                    : null;
    if (!output) throw new Error(`Unexpected model boundary: ${name}`);
    return { status: "completed", output_parsed: output, usage: { input_tokens: 10, output_tokens: 10 } };
  });
  mocks.lookup.mockResolvedValue({
    status: "completed",
    output: [
      { type: "web_search_call" },
      {
        type: "message",
        content: [
          {
            type: "output_text",
            annotations: [
              {
                type: "url_citation",
                url: "https://nationalcareers.service.gov.uk/job-profiles/countryside-ranger",
              },
              { type: "url_citation", url: "https://greenjobsfornature.org/careers/ranger/" },
            ],
          },
        ],
      },
    ],
  });
  mocks.fetch.mockImplementation(async (url: string) => ({
    url,
    text: `<main>${evidence.repeat(8)}</main>`,
    contentType: "text/html",
  }));
  mocks.insert.mockResolvedValue({ error: null });
  mocks.publish.mockResolvedValue({ published: 1, deferred: [] });
});
it("rejects invented titles, insufficient evidence, generic families, existing occupations and staff exclusions", () => {
  const candidate = { candidate: { slug: "ranger", label: "Ranger", titles: ["Ranger"] } };
  expect(eligibleDiscoveredFamily(candidate, workspace(9))).toBeNull();
  expect(
    eligibleDiscoveredFamily(
      { candidate: { ...candidate.candidate, titles: ["Imagined Ranger"] } },
      workspace(),
    ),
  ).toBeNull();
  for (const slug of ["officer", "ecologist"])
    expect(eligibleDiscoveredFamily({ candidate: { ...candidate.candidate, slug } }, workspace())).toBeNull();
  const single = workspace();
  single.jobs = single.jobs.map((job) => ({ ...job, organisation_name: "Same employer" }));
  expect(eligibleDiscoveredFamily(candidate, single)).toBeNull();
  const excluded = workspace();
  excluded.aliases = [{ normalized_title: "ranger", role_slug: null }];
  expect(eligibleDiscoveredFamily(candidate, excluded)).toBeNull();
});
it("publishes a comprehensive new family only after factual and independent editorial approval", async () => {
  expect(await expandCareerGuides(workspace())).toMatchObject({
    status: "published",
    slug: "ranger",
    adverts: 10,
    employers: 2,
    published: 1,
  });
  const saved = mocks.insert.mock.calls[0][0];
  expect(careerGuideEditorialIssues(saved.content)).toEqual([]);
  expect(saved.title_keys).toEqual(["ranger"]);
  expect(saved.research_evidence).toEqual(
    expect.arrayContaining([expect.objectContaining({ excerpt: evidence, paragraph: 0 })]),
  );
  expect(mocks.review).toHaveBeenCalledTimes(1);
  expect(mocks.publish).toHaveBeenCalledWith(
    expect.objectContaining({ catalogue: [expect.objectContaining({ slug: "ranger" })] }),
  );
});
it("does no research below the evidence threshold", async () => {
  expect(await expandCareerGuides(workspace(9))).toMatchObject({ status: "below_threshold" });
  expect(mocks.parse).not.toHaveBeenCalled();
});
it("rejects the original four-paragraph guide even if a reviewer would approve every fact", async () => {
  mocks.draft.mockReturnValue({
    sections: ["duties", "entry", "skills", "progression"].map((topic) => ({
      topic,
      paragraphs: [{ text: evidence, kind: "fact", evidence: [{ page: 1, excerpt: evidence }] }],
    })),
  });
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "incomplete_comprehensive_draft" });
  expect(mocks.review).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("cannot pad a thin guide with nine headings, live modules or copied paragraphs", async () => {
  const draft = comprehensiveDraft();
  draft.sections = draft.sections.map((s) => ({
    ...s,
    paragraphs: s.paragraphs.slice(0, 2).map((p) => ({
      ...p,
      text:
        p.kind === "fact"
          ? evidence
          : "Our suggestion is to compare an actual vacancy carefully and identify a useful next step before deciding to apply for a job.",
    })),
  }));
  mocks.draft.mockReturnValue(draft);
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "incomplete_comprehensive_draft" });
  expect(mocks.draft).toHaveBeenCalledTimes(1);
  expect(mocks.review).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("rejects long generic filler when editorial review fails despite complete factual approval", async () => {
  mocks.review.mockReturnValue({
    ...approved(),
    comprehensive: false,
    issues: ["Generic coaching; no useful occupation-specific detail"],
  });
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "editorial_review_deferred" });
  expect(mocks.draft).toHaveBeenCalledTimes(2);
  expect(mocks.review).toHaveBeenCalledTimes(2);
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("retains the complete guide and repeats independent review after one correction", async () => {
  mocks.review
    .mockReturnValueOnce({
      ...approved(),
      approvedParagraphIds: approved().approvedParagraphIds.filter((id) => id !== "applications:0"),
      issues: ["Unclear application example"],
    })
    .mockReturnValueOnce(approved());
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "published" });
  expect(mocks.draft).toHaveBeenCalledTimes(2);
  expect(mocks.review).toHaveBeenCalledTimes(2);
  expect(careerGuideEditorialIssues(mocks.insert.mock.calls[0][0].content)).toEqual([]);
  const repair = mocks.parse.mock.calls.filter(
    ([r]) => r.text.format.name === "comprehensive_career_advice",
  )[1][0];
  expect(JSON.parse(repair.input).issues).toContain("Unclear application example");
});
it("revokes a factual paragraph rejected by final review before the correction attempt", async () => {
  const review = approved();
  review.approvedParagraphIds = review.approvedParagraphIds.filter((id) => id !== "entry:0");
  mocks.review.mockReturnValue(review);
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "editorial_review_deferred" });
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.review).toHaveBeenCalledTimes(1);
  const repair = mocks.parse.mock.calls.filter(
    ([r]) => r.text.format.name === "comprehensive_career_advice",
  )[1][0];
  const removed = fixtureResearch().ids.get(
    comprehensiveDraft().sections.find((s) => s.topic === "entry")!.paragraphs[0].text,
  )!;
  expect(JSON.parse(repair.input).verifiedFacts.some((f: { id: string }) => removed.includes(f.id))).toBe(
    false,
  );
});
it("uses the single research correction to restore core facts revoked by the final article review", async () => {
  const rejected = {
    ...approved(),
    approvedParagraphIds: approved().approvedParagraphIds.filter((id) => !id.startsWith("entry:")),
    issues: ["Entry criteria must preserve desirable rather than mandatory wording"],
  };
  mocks.review.mockReturnValueOnce(rejected).mockReturnValueOnce(approved());
  const entry = fixtureResearch().facts.filter((f) => f.topic === "entry");
  mocks.factRepair.mockReturnValue({ facts: entry });
  mocks.factReview
    .mockImplementationOnce(() => factDecisions())
    .mockImplementationOnce(() => factDecisions(entry));
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "published" });
  expect(mocks.factRepair).toHaveBeenCalledTimes(1);
  expect(mocks.factReview).toHaveBeenCalledTimes(2);
  expect(mocks.review).toHaveBeenCalledTimes(2);
  const repair = mocks.parse.mock.calls.find(([r]) => r.text.format.name === "career_fact_correction")![0];
  expect(JSON.parse(repair.input).review).toContain(
    "Entry criteria must preserve desirable rather than mandatory wording",
  );
});
it("does not grant another research correction after spending it on initial coverage", async () => {
  const facts = fixtureResearch().facts;
  const experience = facts.filter((f) => f.topic === "experience");
  mocks.factReview
    .mockReturnValueOnce(
      factDecisions(
        facts,
        experience.map((f) => f.id),
      ),
    )
    .mockReturnValueOnce(factDecisions(experience));
  mocks.factRepair.mockReturnValue({ facts: experience });
  mocks.review.mockReturnValue({
    ...approved(),
    approvedParagraphIds: approved().approvedParagraphIds.filter((id) => !id.startsWith("entry:")),
    issues: ["Entry claims rejected"],
  });
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "editorial_review_deferred" });
  expect(mocks.factRepair).toHaveBeenCalledTimes(1);
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("repairs lost core detail even when enough entry facts remain to satisfy numeric coverage", async () => {
  const base = fixtureResearch().facts;
  const all = [
    ...base,
    ...Array.from({ length: 4 }, (_, i) => ({
      ...base.find((f) => f.topic === "entry")!,
      id: `f${80 + i}`,
      text: `Additional synthetic entry example ${i}: ${base.find((f) => f.topic === "entry")!.text}`,
    })),
  ];
  const entry = all.filter((f) => f.topic === "entry");
  expect(entry.length - 3).toBeGreaterThanOrEqual(2);
  const full = assembleCareerAdvice(selectArticle(comprehensiveDraft()), all);
  const complete = {
    ...approved(),
    approvedParagraphIds: full.sections.flatMap((s) => s.paragraphs.map((_, i) => `${s.topic}:${i}`)),
  };
  mocks.factBank.mockReturnValue({ facts: all });
  mocks.factReview
    .mockReturnValueOnce(factDecisions(all))
    .mockReturnValueOnce(factDecisions(entry.slice(0, 3)));
  mocks.factRepair.mockReturnValue({ facts: entry.slice(0, 3) });
  mocks.review
    .mockReturnValueOnce({
      ...complete,
      approvedParagraphIds: complete.approvedParagraphIds.filter((id) => id !== "entry:0"),
      issues: ["Preserve optional qualification wording"],
    })
    .mockReturnValueOnce(complete);
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "published" });
  expect(mocks.factRepair).toHaveBeenCalledTimes(1);
  const repair = mocks.parse.mock.calls.find(([r]) => r.text.format.name === "career_fact_correction")![0];
  expect(JSON.parse(repair.input).missing).toContain(
    "entry: repair useful core facts rejected by final review, even if minimum counts remain satisfied",
  );
});
it("rejects fabricated source excerpts before an article can be assembled", async () => {
  mocks.factBank.mockReturnValue({
    facts: fixtureResearch().facts.map((f) => ({
      ...f,
      evidence: [
        { page: 1, excerpt: "This invented quotation was never present in the fetched source page." },
      ],
    })),
  });
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "insufficient_verified_research" });
  expect(mocks.draft).not.toHaveBeenCalled();
  expect(mocks.review).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("the writer cannot replace the approved citations with its own single-host evidence", async () => {
  const draft = comprehensiveDraft();
  for (const s of draft.sections) for (const p of s.paragraphs) for (const e of p.evidence) e.page = 1;
  mocks.draft.mockReturnValue(draft);
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "published" });
  expect(mocks.draft).toHaveBeenCalledTimes(1);
  expect(mocks.review).toHaveBeenCalledTimes(1);
  expect(
    new Set(
      mocks.insert.mock.calls[0][0].content.sources.map((s: { url: string }) => new URL(s.url).hostname),
    ).size,
  ).toBeGreaterThanOrEqual(2);
});
it("cannot research or publish unfetched sources and rejects lookalike hosts", async () => {
  mocks.fetch.mockRejectedValue(new Error("Unavailable source"));
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "insufficient_sources" });
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(isGuideResearchUrl(new URL("https://nationalcareers.service.gov.uk.attacker.example/path"))).toBe(
    false,
  );
  expect(isGuideResearchUrl(new URL("http://nationalcareers.service.gov.uk/path"))).toBe(false);
});
it("recomputes the ten-advert threshold after individual title review", async () => {
  const data = workspace(9);
  data.jobs.push({ ...data.jobs[0], id: 100, title: "Grounds Maintenance Officer" });
  mocks.discovery.mockReturnValue({
    candidates: [{ slug: "ranger", label: "Ranger", titles: ["Ranger", "Grounds Maintenance Officer"] }],
  });
  expect(await expandCareerGuides(data)).toMatchObject({ status: "insufficient_reviewed_evidence" });
  expect(mocks.lookup).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("tries a second occupation only when source collection fails, preserving editorial gates", async () => {
  const data = workspace();
  data.jobs.push(...data.jobs.map((job) => ({ ...job, id: job.id + 100, title: "Trail Crew Leader" })));
  mocks.discovery
    .mockReturnValueOnce({ candidates: [{ slug: "ranger", label: "Ranger", titles: ["Ranger"] }] })
    .mockReturnValueOnce({
      candidates: [{ slug: "trail-crew-leader", label: "Trail Crew Leader", titles: ["Trail Crew Leader"] }],
    });
  mocks.fetch.mockImplementation(async (url: string) => {
    if (mocks.lookup.mock.calls.length === 1) throw new Error("Unavailable");
    return { url, text: `<main>${evidence.repeat(8)}</main>`, contentType: "text/html" };
  });
  expect(await expandCareerGuides(data)).toMatchObject({ status: "published", slug: "trail-crew-leader" });
  expect(mocks.lookup).toHaveBeenCalledTimes(2);
});
it("prioritises two authoritative hosts while retaining direct occupational PDFs", () => {
  const urls = guideResearchUrls(
    [
      "https://nationalcareers.service.gov.uk/job-profiles/countryside-ranger",
      "https://nationalcareers.service.gov.uk/job-profiles/countryside-officer",
      "https://lantra.co.uk/careers/ranger.pdf",
      "https://greenjobsfornature.org/careers/ranger/",
    ],
    "ranger",
  );
  expect(urls.slice(0, 2).map((url) => new URL(url).hostname)).toEqual([
    "nationalcareers.service.gov.uk",
    "skillsengland.education.gov.uk",
  ]);
  expect(urls.some((url) => url.endsWith(".pdf"))).toBe(true);
});
it("counts qualifying occupation cohorts and keeps independently checked hints when naming misses them", async () => {
  const jobs = workspace().jobs.map((job, id) => ({ ...job, title: id % 2 ? "Senior Ranger" : "Ranger" }));
  expect(occupationCohorts(jobs).find((c) => c.phrase === "ranger")).toMatchObject({
    adverts: 10,
    employers: 2,
  });
  expect(occupationCohorts(jobs).some((c) => c.phrase === "senior")).toBe(false);
  mocks.discovery.mockReturnValue({ candidates: [] });
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "published", slug: "ranger" });
});
it("keeps definition, direct role, development and progression sources within the six-page budget", () => {
  const urls = guideResearchUrls(
    ["https://nationalcareers.service.gov.uk/job-profiles/civil-service-manager"],
    "programme-manager",
  );
  expect(urls[0]).toContain("programme-manager-master");
  expect(new URL(urls[0]).hostname).not.toBe(new URL(urls[1]).hostname);
  expect(urls[2]).toContain("ucl.ac.uk/career-frameworks/role-profile/ppm-grade-9");
  expect(urls[3]).toContain("what-is-programme-management");
  expect(urls[4]).toContain("leadership-level-project-and-programme-management");
  expect(guideResearchUrls([], "crew-leader").slice(0, 6).join(" ")).toContain(
    "washington-conservation-corps/supervisor-positions",
  );
  expect(guideResearchUrls([], "crew-leader")[1]).toContain("specifications/1244");
});
it("the replacement Ranger baseline clears the same structural quality floor as generated guides", () => {
  expect(careerGuideEditorialIssues(rangerGuide)).toEqual([]);
  const content = careerContentFromDraft("ranger", "Ranger", comprehensiveDraft(), [
    { url: "https://nationalcareers.service.gov.uk/ranger", text: evidence },
    { url: "https://skillsengland.education.gov.uk/ranger", text: evidence },
  ]);
  expect(careerGuideEditorialIssues(content)).toEqual([]);
});

it("can run real-engine verification without any family insert or publication side effect", async () => {
  const result = await researchCareerGuide({ slug: "ranger", label: "Ranger", titles: ["Ranger"] });
  expect(result.status).toBe("ready");
  expect(result.editorialReview).toMatchObject({ comprehensive: true });
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("rejects review IDs outside the exact facts supplied to that review", async () => {
  mocks.factReview.mockReturnValue(factDecisions([{ ...fixtureResearch().facts[0], id: "f99" }]));
  expect((await researchCareerGuide({ slug: "ranger", label: "Ranger", titles: ["Ranger"] })).status).toBe(
    "fact_review_deferred",
  );
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("cannot substitute carefully scoped neighbouring-role facts for direct occupational research", async () => {
  const all = fixtureResearch().facts;
  mocks.factReview.mockReturnValue(
    factDecisions(
      all,
      [],
      all.filter((f) => ["role", "entry", "duties"].includes(f.topic)).map((f) => f.id),
    ),
  );
  const result = await researchCareerGuide({ slug: "ranger", label: "Ranger", titles: ["Ranger"] });
  expect(result.status).toBe("insufficient_verified_research");
  expect(
    "reviewIssues" in result &&
      result.reviewIssues?.some((i: { reason: string }) => i.reason.includes("direct occupation")),
  ).toBe(true);
  expect(mocks.draft).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("cannot assemble an article when independent fact review rejects essential research", async () => {
  mocks.factReview.mockReturnValue(
    factDecisions(
      fixtureResearch().facts,
      fixtureResearch()
        .facts.filter((f) => f.topic === "entry")
        .map((f) => f.id),
    ),
  );
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "insufficient_verified_research" });
  expect(mocks.draft).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("repairs missing research once and independently verifies the corrected facts before drafting", async () => {
  const all = fixtureResearch().facts;
  mocks.factReview
    .mockReturnValueOnce(
      factDecisions(
        all,
        all.filter((f) => f.topic === "experience").map((f) => f.id),
      ),
    )
    .mockReturnValue(factDecisions(all.filter((f) => f.topic === "experience")));
  mocks.factRepair.mockReturnValue({ facts: all.filter((f) => f.topic === "experience") });
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "published" });
  expect(mocks.factRepair).toHaveBeenCalledTimes(1);
  expect(mocks.factReview).toHaveBeenCalledTimes(2);
});

it("gives the writer source-host metadata so it can actually meet the two-source rule", async () => {
  await expandCareerGuides(workspace());
  const request = mocks.parse.mock.calls.find(
    ([r]) => r.text.format.name === "comprehensive_career_advice",
  )![0];
  const facts = JSON.parse(request.input).verifiedFacts;
  expect(new Set(facts.flatMap((f: { sourceHosts: string[] }) => f.sourceHosts)).size).toBeGreaterThanOrEqual(
    2,
  );
  expect(facts.every((f: { sourceHosts: string[] }) => f.sourceHosts.length > 0)).toBe(true);
});

it("replays real discovery, exact-title review and research in dry-run mode without saving or publishing", async () => {
  expect(await expandCareerGuides(workspace(), { dryRun: true })).toMatchObject({
    status: "verified_preview",
    adverts: 10,
    employers: 2,
    comprehensive: true,
    content: expect.objectContaining({ slug: "ranger" }),
  });
  expect(mocks.discovery).toHaveBeenCalledTimes(1);
  expect(mocks.grouping).toHaveBeenCalledTimes(1);
  expect(mocks.review).toHaveBeenCalledTimes(1);
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});
