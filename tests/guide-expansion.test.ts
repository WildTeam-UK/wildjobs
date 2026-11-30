import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  parse: vi.fn(),
  lookup: vi.fn(),
  fetch: vi.fn(),
  insert: vi.fn(),
  publish: vi.fn(),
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
} from "../lib/guide-expansion";
import { pilotGuides } from "../lib/guide-content";
import type { guideWorkspace } from "../lib/guide-workflow";
const text =
  "Rangers maintain habitats and support conservation. Entry routes vary between employers and may include practical experience. They use communication and habitat management skills. Experienced rangers may lead site work.";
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
      feed_text: text.repeat(2),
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
  const usage = { input_tokens: 10, output_tokens: 10 };
  mocks.parse
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { candidates: [{ slug: "ranger", label: "Ranger", titles: ["Ranger"] }] },
      usage,
    })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { supportedTitleIds: [1] },
      usage,
    })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: {
        sections: ["duties", "entry", "skills", "progression"].map((topic, i) => ({
          topic,
          text,
          excerpt: text,
          page: (i % 2) + 1,
        })),
      },
      usage,
    })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { supported: ["duties", "entry", "skills", "progression"] },
      usage,
    });
  mocks.lookup.mockResolvedValue({
    status: "completed",
    usage,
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
    text: `<main>${text.repeat(4)}</main>`,
    contentType: "text/html",
  }));
  mocks.insert.mockResolvedValue({ error: null });
  mocks.publish.mockResolvedValue({ published: 1, deferred: [] });
});
it("rejects invented titles, insufficient evidence, generic families and existing occupations", () => {
  const candidate = { candidate: { slug: "ranger", label: "Ranger", titles: ["Ranger"] } };
  expect(eligibleDiscoveredFamily(candidate, workspace(9))).toBeNull();
  expect(
    eligibleDiscoveredFamily(
      { candidate: { ...candidate.candidate, titles: ["Imagined Ranger"] } },
      workspace(),
    ),
  ).toBeNull();
  expect(
    eligibleDiscoveredFamily({ candidate: { ...candidate.candidate, slug: "officer" } }, workspace()),
  ).toBeNull();
  expect(
    eligibleDiscoveredFamily({ candidate: { ...candidate.candidate, slug: "ecologist" } }, workspace()),
  ).toBeNull();
  const single = workspace();
  single.jobs = single.jobs.map((job) => ({ ...job, organisation_name: "Same employer" }));
  expect(eligibleDiscoveredFamily(candidate, single)).toBeNull();
  const excluded = workspace();
  excluded.aliases = [{ normalized_title: "ranger", role_slug: null }];
  expect(eligibleDiscoveredFamily(candidate, excluded)).toBeNull();
});
it("researches and publishes a genuinely new tenth-advert family with verified sources and exact title mappings", async () => {
  const result = await expandCareerGuides(workspace());
  expect(result).toMatchObject({
    status: "published",
    slug: "ranger",
    adverts: 10,
    employers: 2,
    published: 1,
  });
  expect(mocks.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      slug: "ranger",
      title_keys: ["ranger"],
      content: expect.objectContaining({ slug: "ranger", kind: "career" }),
    }),
  );
  expect(mocks.publish).toHaveBeenCalledWith(
    expect.objectContaining({
      catalogue: [expect.objectContaining({ slug: "ranger" })],
      aliases: [{ normalized_title: "ranger", role_slug: "ranger", automatic: true }],
    }),
  );
});
it("never researches below threshold or publishes unfetched or unsupported sources", async () => {
  expect(await expandCareerGuides(workspace(9))).toMatchObject({ status: "below_threshold" });
  expect(mocks.parse).not.toHaveBeenCalled();
  mocks.parse.mockReset();
  mocks.parse
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { candidates: [{ slug: "ranger", label: "Ranger", titles: ["Ranger"] }] },
    })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { supportedTitleIds: [1] } })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { candidates: [] } });
  mocks.fetch.mockRejectedValue(new Error("Unavailable source"));
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "insufficient_sources" });
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(isGuideResearchUrl(new URL("https://nationalcareers.service.gov.uk.attacker.example/path"))).toBe(
    false,
  );
  expect(isGuideResearchUrl(new URL("http://nationalcareers.service.gov.uk/path"))).toBe(false);
});

it("drops unsupported proposed titles and rechecks the original ten-advert threshold", async () => {
  const data = workspace();
  data.jobs = [...data.jobs, { ...data.jobs[0], id: 100, title: "Grounds Maintenance Officer" }];
  mocks.parse.mockReset();
  const usage = { input_tokens: 10, output_tokens: 10 };
  mocks.parse
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: {
        candidates: [{ slug: "ranger", label: "Ranger", titles: ["Ranger", "Grounds Maintenance Officer"] }],
      },
      usage,
    })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { supportedTitleIds: [1] },
      usage,
    })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: {
        sections: ["duties", "entry", "skills", "progression"].map((topic, i) => ({
          topic,
          text,
          excerpt: text,
          page: (i % 2) + 1,
        })),
      },
      usage,
    })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { supported: ["duties", "entry", "skills", "progression"] },
      usage,
    });
  expect(await expandCareerGuides(data)).toMatchObject({ status: "published", adverts: 10 });
  expect(mocks.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      title_keys: ["ranger"],
      research_evidence: expect.arrayContaining([expect.objectContaining({ excerpt: text })]),
    }),
  );
});

it("limits evidence correction to one pass and never publishes paragraphs still rejected by independent review", async () => {
  mocks.parse.mockReset();
  const usage = { input_tokens: 10, output_tokens: 10 };
  const sections = ["duties", "entry", "skills", "progression"].map((topic, i) => ({
    topic,
    text,
    excerpt: text,
    page: (i % 2) + 1,
  }));
  mocks.parse
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { candidates: [{ slug: "ranger", label: "Ranger", titles: ["Ranger"] }] },
      usage,
    })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { supportedTitleIds: [1] }, usage })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { sections }, usage })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: {
        supported: ["duties"],
        issues: [{ topic: "entry", reason: "Unsupported requirement" }],
      },
      usage,
    })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { sections }, usage })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { supported: ["duties"], issues: [] },
      usage,
    });
  expect(await expandCareerGuides(workspace())).toMatchObject({
    status: "evidence_review_deferred",
    unsupportedTopics: ["entry", "skills", "progression"],
  });
  expect(mocks.parse).toHaveBeenCalledTimes(6);
  expect(JSON.parse(mocks.parse.mock.calls[3][0].input).sections[0].sourceUrl).toContain(
    "nationalcareers.service.gov.uk",
  );
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("corrects a factually supported single-source draft before publishing and independently checks the correction", async () => {
  mocks.parse.mockReset();
  const usage = { input_tokens: 10, output_tokens: 10 };
  const topics = ["duties", "entry", "skills", "progression"];
  const sections = topics.map((topic) => ({ topic, text, excerpt: text, page: 1 }));
  mocks.parse
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { candidates: [{ slug: "ranger", label: "Ranger", titles: ["Ranger"] }] },
      usage,
    })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { supportedTitleIds: [1] }, usage })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { sections }, usage })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { supported: topics, issues: [] }, usage })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { sections: sections.map((section, i) => ({ ...section, page: (i % 2) + 1 })) },
      usage,
    })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { supported: topics, issues: [] }, usage });
  expect(await expandCareerGuides(workspace())).toMatchObject({ status: "published" });
  expect(mocks.parse).toHaveBeenCalledTimes(6);
  expect(mocks.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      content: expect.objectContaining({
        sources: expect.arrayContaining([
          expect.objectContaining({ url: expect.stringContaining("skillsengland.education.gov.uk") }),
        ]),
      }),
    }),
  );
});

it("prioritises distinct authoritative HTML source hosts and keeps verified source hints independent of occupation eligibility", () => {
  const urls = guideResearchUrls(
    [
      "https://nationalcareers.service.gov.uk/job-profiles/countryside-ranger",
      "https://nationalcareers.service.gov.uk/job-profiles/countryside-officer",
      "https://lantra.co.uk/careers/ranger.pdf",
      "https://greenjobsfornature.org/careers/ranger/",
    ],
    "ranger",
  );
  expect(urls.slice(0, 3).map((url) => new URL(url).hostname)).toEqual([
    "nationalcareers.service.gov.uk",
    "skillsengland.education.gov.uk",
    "greenjobsfornature.org",
  ]);
  expect(urls.some((url) => url.endsWith(".pdf"))).toBe(false);
  expect(guideResearchUrls(["https://greenjobsfornature.org/careers/new-role/"], "new-role")).toEqual([
    "https://greenjobsfornature.org/careers/new-role/",
  ]);
});

it("tries a second eligible occupation when the first lacks usable sources, without relaxing publication checks", async () => {
  const data = workspace();
  data.jobs = [
    ...data.jobs,
    ...data.jobs.map((job) => ({ ...job, id: job.id + 100, title: "Trail Crew Leader" })),
  ];
  mocks.parse.mockReset();
  const usage = { input_tokens: 10, output_tokens: 10 };
  const candidate = (slug: string, label: string, title: string) => ({
    status: "completed",
    output_parsed: { candidates: [{ slug, label, titles: [title] }] },
    usage,
  });
  mocks.parse
    .mockResolvedValueOnce(candidate("ranger", "Ranger", "Ranger"))
    .mockResolvedValueOnce({ status: "completed", output_parsed: { supportedTitleIds: [1] }, usage })
    .mockResolvedValueOnce(candidate("trail-crew-leader", "Trail Crew Leader", "Trail Crew Leader"))
    .mockResolvedValueOnce({ status: "completed", output_parsed: { supportedTitleIds: [1] }, usage })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: {
        sections: ["duties", "entry", "skills", "progression"].map((topic, i) => ({
          topic,
          text,
          excerpt: text,
          page: (i % 2) + 1,
        })),
      },
      usage,
    })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { supported: ["duties", "entry", "skills", "progression"], issues: [] },
      usage,
    });
  mocks.fetch.mockImplementation(async (url: string) => {
    if (mocks.lookup.mock.calls.length === 1) throw new Error("Source unavailable");
    return { url, text: `<main>${text.repeat(4)}</main>`, contentType: "text/html" };
  });
  expect(await expandCareerGuides(data)).toMatchObject({
    status: "published",
    slug: "trail-crew-leader",
    adverts: 10,
  });
  expect(mocks.lookup).toHaveBeenCalledTimes(2);
  expect(JSON.parse(mocks.parse.mock.calls[2][0].input).unavailableFamilies).toEqual(["ranger"]);
});

it("finds qualifying title cohorts from canonical adverts while excluding generic occupation words", () => {
  const data = workspace();
  data.jobs = data.jobs.map((job, id) => ({ ...job, title: id % 2 ? "Senior Ranger" : "Ranger" }));
  const cohorts = occupationCohorts(data.jobs);
  expect(cohorts.find((cohort) => cohort.phrase === "ranger")).toMatchObject({ adverts: 10, employers: 2 });
  expect(cohorts.some((cohort) => cohort.phrase === "senior")).toBe(false);
  expect(occupationCohorts(data.jobs.map((job) => ({ ...job, organisation_name: "Same employer" })))).toEqual(
    [],
  );
});

it("keeps an independently verified qualifying cohort when the naming model proposes no families", async () => {
  mocks.parse.mockReset();
  const usage = { input_tokens: 10, output_tokens: 10 };
  mocks.parse
    .mockResolvedValueOnce({ status: "completed", output_parsed: { candidates: [] }, usage })
    .mockResolvedValueOnce({ status: "completed", output_parsed: { supportedTitleIds: [1] }, usage })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: {
        sections: ["duties", "entry", "skills", "progression"].map((topic, i) => ({
          topic,
          text,
          excerpt: text,
          page: (i % 2) + 1,
        })),
      },
      usage,
    })
    .mockResolvedValueOnce({
      status: "completed",
      output_parsed: { supported: ["duties", "entry", "skills", "progression"], issues: [] },
      usage,
    });
  expect(await expandCareerGuides(workspace())).toMatchObject({
    status: "published",
    slug: "ranger",
    adverts: 10,
    employers: 2,
  });
  expect(JSON.parse(mocks.parse.mock.calls[0][0].input).cohorts).toEqual(
    expect.arrayContaining([expect.objectContaining({ phrase: "ranger", adverts: 10, employers: 2 })]),
  );
});
