import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  parse: vi.fn(),
  process: vi.fn(),
  progress: {} as Record<string, unknown>,
  tables: new Map<string, Record<string, unknown>[]>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("openai", () => ({
  default: class {
    responses = { parse: mocks.parse };
  },
}));
vi.mock("../lib/guide-expansion", () => ({ processCareerGuideCandidate: mocks.process }));
vi.mock("../lib/supabase/trusted", () => ({
  createTrustedClient: () => ({
    rpc: async () => ({ data: mocks.progress, error: null }),
    from: (name: string) => {
      const rows = () => mocks.tables.get(name) ?? [];
      const key = name === "career_guide_backlog" ? "slug" : "normalized_title";
      const query = {
        select: () => query,
        order: () => query,
        range: async (from: number, to: number) => ({ data: rows().slice(from, to + 1), error: null }),
        upsert: async (values: Record<string, unknown>[]) => {
          const all = new Map(rows().map((r) => [r[key], r]));
          for (const r of values) all.set(r[key], { ...all.get(r[key]), ...r });
          mocks.tables.set(name, [...all.values()]);
          return { error: null };
        },
        update: (value: Record<string, unknown>) => ({
          eq: async (column: string, id: string) => {
            mocks.tables.set(
              name,
              rows().map((r) => (r[column] === id ? { ...r, ...value } : r)),
            );
            return { error: null };
          },
        }),
      };
      return query;
    },
  }),
}));
import {
  guideDiscoveryTitles,
  reconcileGuideBacklog,
  nextGuideCandidate,
  validateTitleAssessments,
  maintainGuideDiscovery,
  applyGuideTaxonomy,
} from "../lib/guide-discovery-backlog";
import type { guideWorkspace } from "../lib/guide-workflow";
import type { GuideTitleAssessment } from "../lib/guide-database.types";
import { rangerGuide } from "../lib/ranger-guide-content";
type Workspace = Awaited<ReturnType<typeof guideWorkspace>>;
const now = new Date("2026-11-30T14:00:00Z");
function workspace(count = 10): Workspace {
  return {
    schemaReady: true,
    catalogue: [],
    aliases: [],
    revisions: [],
    jobs: Array.from({ length: count }, (_, id) => ({
      id,
      title: `Legal Adviser ${id}`,
      organisation_name: `Employer ${id % 2}`,
      feed_text: "Detailed legal and conservation duties. ".repeat(10),
      feed_hash: `hash${id}`,
      source_url: `https://example.test/${id}`,
      source_name: "Test",
      sector_slugs: [],
      salary_text: "Not stated",
      country_code: "GB",
      hours_type: "Full time",
      engagement_type: "Paid",
      posted_at: "2020-01-01T00:00:00Z",
      first_seen_at: "2020-01-01T00:00:00Z",
      closes_at: "2020-02-01T00:00:00Z",
      is_active: false,
      merged_into: null,
    })),
  };
}
const assessments = (w: Workspace): GuideTitleAssessment[] =>
  guideDiscoveryTitles(w, now).map((t) => ({
    normalized_title: t.key,
    family_slug: "lawyer",
    family_label: "Lawyer",
    disposition: "occupation",
    reason: "Explicit legal occupation",
    assessed_at: now.toISOString(),
  }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.tables.clear();
  mocks.progress = {};
  mocks.process.mockResolvedValue({ status: "published", published: 1 });
  mocks.parse.mockImplementation(async (r) =>
    r.text.format.name === "complete_occupation_taxonomy"
      ? {
          status: "completed",
          output_parsed: {
            reviewedSlugs: [
              ...new Set((JSON.parse(r.input).families as { slug: string }[]).map((f) => f.slug)),
            ],
            merges: [],
          },
          usage: { input_tokens: 10, output_tokens: 10 },
        }
      : {
          status: "completed",
          output_parsed: {
            results: JSON.parse(r.input).titles.map((t: { id: number }) => ({
              id: t.id,
              disposition: "occupation",
              family: { slug: "lawyer", label: "Lawyer" },
              reason: "Explicit legal occupation",
            })),
          },
          usage: { input_tokens: 10, output_tokens: 10 },
        },
  );
});
it("assesses every archive title, including singleton titles beyond any top-twenty group", () => {
  const w = workspace(250);
  w.jobs.push({ ...w.jobs[0], id: 999, title: "Trail Crew Leader" });
  expect(guideDiscoveryTitles(w, now)).toHaveLength(251);
  expect(guideDiscoveryTitles(w, now).some((t) => t.key === "trail crew leader")).toBe(true);
});
it("combines independently approved seniority splits before applying the occupation threshold", () => {
  const w = workspace(12);
  const a = assessments(w).map((a, i) => ({
    ...a,
    family_slug: i < 6 ? "communications-officer" : "communications-manager",
    family_label: i < 6 ? "Communications officer" : "Communications manager",
  }));
  const proposal = {
    reviewedSlugs: ["communications-officer", "communications-manager"],
    merges: [
      {
        slug: "communications-specialist",
        label: "Communications specialist",
        sourceSlugs: ["communications-officer", "communications-manager"],
      },
    ],
  };
  expect(reconcileGuideBacklog(w, a, [], now).every((b) => b.status === "below_threshold")).toBe(true);
  const merged = applyGuideTaxonomy(a, proposal, ["communications-specialist"], []);
  expect(reconcileGuideBacklog(w, merged, [], now)[0]).toMatchObject({
    slug: "communications-specialist",
    adverts: 12,
    status: "eligible",
  });
  expect(applyGuideTaxonomy(a, proposal, [], [])).toEqual(a);
  expect(() =>
    applyGuideTaxonomy(a, { ...proposal, reviewedSlugs: ["communications-officer"] }, [], []),
  ).toThrow("Every proposed occupation");
  expect(() =>
    applyGuideTaxonomy(a, proposal, ["communications-specialist"], ["communications-officer"]),
  ).toThrow("frozen");
  expect(
    applyGuideTaxonomy(
      a,
      { ...proposal, merges: [{ ...proposal.merges[0], slug: "communications-officer" }] },
      ["communications-officer"],
      ["communications-officer"],
    ).every((row) => row.family_slug === "communications-officer"),
  ).toBe(true);
});
it("assesses related-role review cases such as Project Coordinator rather than silently excluding them", () => {
  const w = workspace();
  w.jobs[0] = { ...w.jobs[0], title: "Project Coordinator" };
  expect(guideDiscoveryTitles(w, now).some((t) => t.key === "project coordinator")).toBe(true);
  w.aliases = [{ normalized_title: "project coordinator", role_slug: null }];
  expect(guideDiscoveryTitles(w, now).some((t) => t.key === "project coordinator")).toBe(false);
});
it("counts closed adverts older than a year, deduplicates canonical IDs, and preserves staff exclusions", () => {
  const w = workspace();
  const a = assessments(w);
  w.jobs.push(w.jobs[0], { ...w.jobs[0], id: 100, merged_into: 0 });
  const b = reconcileGuideBacklog(w, a, [], now)[0];
  expect(b).toMatchObject({ status: "eligible", adverts: 10, employers: 2 });
  w.aliases = [{ normalized_title: "legal adviser 0", role_slug: null }];
  expect(reconcileGuideBacklog(w, a, [b], now)[0]).toMatchObject({ status: "below_threshold", adverts: 9 });
});
it("never combines missing employer names or stale retained evidence to manufacture eligibility", () => {
  const w = workspace();
  w.jobs = w.jobs.map((j) => ({
    ...j,
    organisation_name: "Organisation not stated",
    feed_text: "short",
    retained_evidence_hash: "stale",
  }));
  expect(reconcileGuideBacklog(w, assessments(w), [], now)[0]).toMatchObject({
    status: "below_threshold",
    adverts: 0,
    employers: 0,
  });
});
it("rejects omitted, duplicate, invented or inconsistent title assessments", () => {
  const titles = [
    { key: "lawyer", title: "Lawyer" },
    { key: "attorney", title: "Attorney" },
  ];
  const result = {
    id: 1,
    disposition: "occupation",
    family: { slug: "lawyer", label: "Lawyer" },
    reason: "Explicit legal occupation",
  };
  for (const results of [
    [result],
    [result, result],
    [result, { ...result, id: 3 }],
    [result, { ...result, id: 2, family: null }],
  ])
    expect(() => validateTitleAssessments({ results }, titles)).toThrow();
});
it("keeps deferred reasons and backoff until evidence changes, and advances past a failed largest family", () => {
  const w = workspace(),
    a = assessments(w),
    b = reconcileGuideBacklog(w, a, [], now)[0];
  const blocked = {
    ...b,
    status: "deferred" as const,
    reason: "Sources unavailable",
    last_attempt_at: now.toISOString(),
    next_attempt_at: "2026-12-01T00:00:00Z",
    attempts: 1,
  };
  expect(reconcileGuideBacklog(w, a, [blocked], now)[0]).toMatchObject({
    status: "deferred",
    reason: "Sources unavailable",
  });
  const next = { ...b, slug: "trail-crew-leader", adverts: 11 };
  expect(nextGuideCandidate([blocked, next], now)?.slug).toBe("trail-crew-leader");
  w.jobs.push({ ...w.jobs[0], id: 101 });
  expect(reconcileGuideBacklog(w, a, [blocked], now)[0].status).toBe("eligible");
});
it("resumes the complete title inventory across invocations and publishes from the persisted backlog", async () => {
  const w = workspace(250);
  expect(await maintainGuideDiscovery(w)).toMatchObject({ status: "classification_pending", unassessed: 10 });
  expect(mocks.process).not.toHaveBeenCalled();
  expect(await maintainGuideDiscovery(w)).toMatchObject({
    status: "published",
    unassessed: 0,
    slug: "lawyer",
  });
  expect(
    mocks.parse.mock.calls.filter(([r]) => r.text.format.name === "all_archive_occupation_assessment"),
  ).toHaveLength(4);
  const seen = mocks.parse.mock.calls
    .filter(([r]) => r.text.format.name === "all_archive_occupation_assessment")
    .flatMap(([r]) => JSON.parse(r.input).titles.map((t: { title: string }) => t.title));
  expect(seen).toHaveLength(250);
  expect(new Set(seen).size).toBe(250);
  expect(mocks.process).toHaveBeenCalledWith(
    w,
    expect.objectContaining({ slug: "lawyer", titles: expect.arrayContaining(["legal adviser 249"]) }),
    expect.any(Number),
  );
  expect(mocks.tables.get("career_guide_backlog")?.[0]).toMatchObject({
    status: "published",
    adverts: 250,
    attempts: 1,
  });
});
it("persists a concrete research blocker and retry date without losing the candidate", async () => {
  mocks.process.mockResolvedValue({
    status: "editorial_review_deferred",
    reviewIssues: [{ topic: "editorial", reason: "Entry routes lack verified detail" }],
  });
  expect(await maintainGuideDiscovery(workspace())).toMatchObject({ status: "deferred", slug: "lawyer" });
  expect(mocks.tables.get("career_guide_backlog")?.[0]).toMatchObject({
    status: "deferred",
    reason: "editorial_review_deferred; Entry routes lack verified detail",
    attempts: 1,
  });
});
it("reports published evidence using approved title mappings rather than rejected proposals", () => {
  const w = workspace(),
    a = assessments(w);
  w.catalogue = [{ ...rangerGuide, slug: "lawyer", matchSlug: "lawyer", accent: "Lawyer" }];
  w.aliases = a
    .slice(0, 9)
    .map((a) => ({ normalized_title: a.normalized_title, role_slug: "lawyer", automatic: true }));
  w.revisions = [
    {
      id: 1,
      guide_slug: "lawyer",
      input_hash: "fixture",
      content: {},
      evidence: {},
      status: "published",
      created_at: now.toISOString(),
      reviewed_at: now.toISOString(),
    },
  ];
  expect(reconcileGuideBacklog(w, a, [], now)[0]).toMatchObject({
    status: "published",
    adverts: 9,
    title_keys: expect.not.arrayContaining(["legal adviser 9"]),
  });
});
it("reuses the completed taxonomy after publication instead of paying to classify the same archive again", async () => {
  const w = workspace();
  const result = await maintainGuideDiscovery(w);
  mocks.progress = result;
  const calls = mocks.parse.mock.calls.length;
  w.catalogue = [{ ...rangerGuide, slug: "lawyer", matchSlug: "lawyer", accent: "Lawyer" }];
  w.aliases = assessments(w).map((a) => ({
    normalized_title: a.normalized_title,
    role_slug: "lawyer",
    automatic: true,
  }));
  w.revisions = [
    {
      id: 1,
      guide_slug: "lawyer",
      input_hash: "fixture",
      content: {},
      evidence: {},
      status: "published",
      created_at: now.toISOString(),
      reviewed_at: now.toISOString(),
    },
  ];
  expect(await maintainGuideDiscovery(w)).toMatchObject({ status: "up_to_date", unassessed: 0 });
  w.jobs.push({ ...w.jobs[0], id: 100, title: "Senior Ecologist" });
  expect(await maintainGuideDiscovery(w)).toMatchObject({ status: "up_to_date", unassessed: 0 });
  expect(mocks.parse).toHaveBeenCalledTimes(calls);
});
