import { expect, it, vi } from "vitest";
import { discoverRecruitment, observeRecruitmentPage, verifiedDiscoveryJobs } from "../lib/source-discovery";
import type { DiscoveryPlan, DiscoveryObservation } from "../lib/source-discovery-types";
import type { SourceTransport } from "../lib/source-crawl";

const empty = { value: "", evidence: "" };
const plan = (values: Partial<DiscoveryPlan> = {}): DiscoveryPlan => ({
  kind: "listing",
  evidence: "",
  jobs: [],
  follow: [],
  needsRendering: false,
  jobLinkSelector: "",
  nextSelector: "",
  ...values,
});
const description =
  "You will tell conservation stories for Nature Trust, work with field teams and communities, and create films that explain wildlife research and restoration. To apply, send a portfolio and application form.";
function advert(page: DiscoveryObservation, title = "Nature's Storyteller") {
  return plan({
    kind: "advert",
    jobs: [
      {
        title,
        startBlock: 0,
        endBlock: page.blocks.length - 1,
        advertEvidence: description,
        organisation: empty,
        location: empty,
        country: empty,
        salary: empty,
        closesAt: empty,
        postedAt: empty,
        engagement: "Not specified",
        engagementEvidence: "",
        fee: empty,
      },
    ],
  });
}
function transport(pages: Record<string, string>): SourceTransport {
  return vi.fn(async (url, _timeout, allow) => {
    expect(allow(new URL(url))).toBe(true);
    const text = url.endsWith("/robots.txt") ? "User-agent: *\nAllow: /" : pages[url];
    if (text === undefined) throw new Error("Source HTTP 404");
    return { url, body: Buffer.from(text), contentType: "text/html" };
  });
}
it("uses the actual title link for a complete inline advert rather than the recruitment homepage", () => {
  const page = observeRecruitmentPage(
    `<main><h2><a href="/vacancy/42">Nature's Storyteller</a></h2><p>${description}</p></main>`,
    "https://new.example.org/jobs",
  );
  const jobs = verifiedDiscoveryJobs(page, advert(page), "Nature Trust", new Date());
  expect(jobs[0].source_url).toBe("https://new.example.org/vacancy/42");
});
it("grounds split ordinal dates without accepting a different date", () => {
  const page = observeRecruitmentPage(
    `<main><h1>Nature's Storyteller</h1><p>${description}</p><p>Deadline: By 31 st December 2026.</p></main>`,
    "https://trust.example.org/jobs",
  );
  const p = advert(page);
  p.jobs[0].closesAt = { value: "2026-12-31", evidence: "31 st December 2026" };
  expect(verifiedDiscoveryJobs(page, p, "Nature Trust", new Date())[0].closes_at).toBe(
    "2026-12-31T23:59:59.999Z",
  );
});
it("applies a shared application window before the role headings, with its explicit timezone", () => {
  const page = observeRecruitmentPage(
    `<main><p>Application period: 30 November 2026 – 17 January 2027, 23:59 CET.</p><h2>Nature's Storyteller</h2><p>${description}</p><h2>Wetland Ranger</h2><p>${description}</p></main>`,
    "https://trust.example.org/jobs",
  );
  const first = advert(page).jobs[0];
  first.startBlock = 1;
  first.endBlock = 2;
  const second = { ...first, title: "Wetland Ranger", startBlock: 3, endBlock: 4 };
  const result = verifiedDiscoveryJobs(page, plan({ jobs: [first, second] }), "Nature Trust", new Date());
  expect(result.map((j) => j.closes_at)).toEqual(["2027-01-17T22:59:00.000Z", "2027-01-17T22:59:00.000Z"]);
});
it("does not turn matching optional job-description documents into mandatory listing targets", async () => {
  const root = "https://trust.example.org/jobs";
  const page = `<main><h2>Nature's Storyteller</h2><p>${description}</p><a href="/Natures-Storyteller.docx">Full position description</a></main>`;
  const read = transport({ [root]: page });
  const result = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    {
      transport: read,
      planner: async (page) => ({
        ...advert(page),
        kind: "listing",
        follow: [{ linkId: 0, purpose: "job" }],
      }),
    },
  );
  expect(result.preview.complete).toBe(true);
  expect(result.items).toHaveLength(1);
  expect(vi.mocked(read).mock.calls.some(([url]) => url.endsWith(".docx"))).toBe(false);
});
it("accepts a verified employer name without an optional legal suffix", () => {
  const page = observeRecruitmentPage(
    `<main><h1>Nature's Storyteller</h1><p>${description}</p></main>`,
    "https://trust.example.org/jobs",
  );
  expect(verifiedDiscoveryJobs(page, advert(page), "Nature Trust Ltd.", new Date())).toHaveLength(1);
});
it("follows a previously unknown external recruitment site using only observed links, then resumes without rereading completed pages", async () => {
  const root = "https://trust.example.org/about",
    board = "https://new-recruiter.example.com/list",
    job = board + "/story";
  const pages = {
    [root]: `<main><h1>Our organisation</h1></main><footer><a href="${board}">Current opportunities</a></footer>`,
    [board]: `<main><h1>Vacancies</h1><a href="${job}">Nature's Storyteller</a></main>`,
    [job]: `<main><h1>Nature's Storyteller</h1><p>${description}</p></main>`,
  };
  const planner = vi.fn(async (page: DiscoveryObservation) =>
    page.url === job
      ? advert(page)
      : plan({
          kind: page.url === root ? "hub" : "listing",
          follow: [{ linkId: 0, purpose: page.url === root ? "page" : "job" }],
        }),
  );
  const read = transport(pages);
  const first = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    { transport: read, planner, pageBudget: 1 },
  );
  expect(first.preview.complete).toBe(false);
  expect(first.preview.adaptive?.verified).toBe(true);
  const second = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    { transport: read, planner, memory: first.preview.adaptive },
  );
  expect(second.preview.complete).toBe(true);
  expect(second.items[0]).toMatchObject({
    title: "Nature's Storyteller",
    organisation_name: "Nature Trust",
    source_url: job,
  });
  expect(planner.mock.calls.map(([page]) => page.url)).toEqual([root, board, job]);
});
it("publishes a verified advert even when another linked advert fails, and never reports the board complete", async () => {
  const root = "https://trust.example.org/jobs",
    good = root + "/good",
    bad = root + "/bad";
  const pages = {
    [root]: `<main><a href="${good}">Nature's Storyteller</a><a href="${bad}">Another opportunity</a></main>`,
    [good]: `<main><h1>Nature's Storyteller</h1><p>${description}</p></main>`,
  };
  const result = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    {
      transport: transport(pages),
      planner: async (page) =>
        page.url === root
          ? plan({ follow: page.links.map((l) => ({ linkId: l.id, purpose: "job" })) })
          : advert(page),
    },
  );
  expect(result.items).toHaveLength(1);
  expect(result.preview.complete).toBe(false);
  expect(result.preview.adaptive?.queue).toHaveLength(1);
});
it("accepts a complete individual advert without requesting optional application documents", async () => {
  const url = "https://trust.example.org/storyteller";
  const read = transport({
    [url]: `<main><h1>Nature's Storyteller</h1><p>${description}</p><a href="/pack.pdf">Download the recruitment pack</a></main>`,
  });
  const result = await discoverRecruitment(
    { url, name: "Nature Trust" },
    {
      transport: read,
      planner: async (page) => ({ ...advert(page), follow: [{ linkId: 0, purpose: "pdf" }] }),
    },
  );
  expect(result.preview.complete).toBe(true);
  expect(result.items).toHaveLength(1);
  expect(vi.mocked(read).mock.calls.some(([u]) => u.endsWith("/pack.pdf"))).toBe(false);
});
it("rejects invented titles, links and dates rather than trusting valid model JSON", async () => {
  const page = observeRecruitmentPage(
    `<main><h1>Nature's Storyteller</h1><p>${description} Closing date: 20 December 2026.</p></main>`,
    "https://trust.example.org/job",
  );
  const proposed = advert(page);
  proposed.jobs[0].title = "Invented Director";
  expect(() => verifiedDiscoveryJobs(page, proposed, "Nature Trust", new Date())).toThrow("advert title");
  proposed.jobs[0].title = "Nature's Storyteller";
  proposed.jobs[0].closesAt = { value: "2026-12-31", evidence: "20 December 2026" };
  expect(() => verifiedDiscoveryJobs(page, proposed, "Nature Trust", new Date())).toThrow("date printed");
  const result = await discoverRecruitment(
    { url: page.url, name: "Nature Trust" },
    {
      transport: transport({ [page.url]: `<main><h1>Vacancies</h1></main>` }),
      planner: async () => plan({ follow: [{ linkId: 999, purpose: "job" }] }),
    },
  );
  expect(result.preview.complete).toBe(false);
  expect(result.preview.adaptive?.verified).toBe(false);
});
it("uses rendered content and continues button pagination instead of treating a JavaScript shell as empty", async () => {
  const root = "https://new.example.org/careers";
  const renderer = vi.fn(async (_url, _crawler, _deadline, clicks = 0) => ({
    url: root,
    html: `<main><h1>${clicks ? "Restoration Storyteller" : "Nature's Storyteller"}</h1><p>${description}</p></main>`,
    more: clicks === 0,
  }));
  const result = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    {
      transport: transport({ [root]: "<main><div>Loading vacancies</div></main>" }),
      renderer,
      planner: async (page) =>
        page.blocks[0].text === "Loading vacancies"
          ? plan({ needsRendering: true })
          : advert(page, page.blocks[0].text),
    },
  );
  expect(result.items).toHaveLength(2);
  expect(result.preview.complete).toBe(true);
  expect(renderer.mock.calls.map((c) => c[3])).toEqual([0, 1]);
});
it("requires explicit empty-board evidence and holds non-job course pages", async () => {
  const root = "https://trust.example.org/jobs";
  const emptyPage = "<main><h1>Careers</h1><p>We have no current vacancies.</p></main>";
  const result = await discoverRecruitment(
    { url: root },
    {
      transport: transport({ [root]: emptyPage }),
      planner: async () => plan({ kind: "empty", evidence: "We have no current vacancies." }),
    },
  );
  expect(result.preview).toMatchObject({ complete: true, count: 0 });
  await expect(
    discoverRecruitment(
      { url: root },
      {
        transport: transport({ [root]: "<main><h1>Certificate course</h1><p>Tuition is £7500.</p></main>" }),
        planner: async () => plan({ kind: "non_job", evidence: "Certificate course" }),
      },
    ),
  ).rejects.toThrow("does not advertise");
});
it("keeps a conditional empty recruitment page connected without claiming a complete empty snapshot", async () => {
  const url = "https://trust.example.org/jobs",
    evidence = "If there aren't currently any suitable open positions above, register your interest.";
  const result = await discoverRecruitment(
    { url },
    {
      transport: transport({ [url]: `<main><h1>Jobs</h1><p>${evidence}</p></main>` }),
      planner: async () => plan({ kind: "empty", evidence }),
    },
  );
  expect(result.preview.complete).toBe(false);
  expect(result.preview.adaptive).toMatchObject({ verified: true, phase: "watching", queue: [], issues: [] });
  expect(result.items).toHaveLength(0);
});
it("keeps participation fees out of salary and retains exact fee evidence for public summaries", () => {
  const fee = "Participation costs €20 per calendar day.";
  const page = observeRecruitmentPage(
    `<main><h1>Field volunteer programme</h1><p>${description} ${fee}</p></main>`,
    "https://trust.example.org/volunteer",
  );
  const proposed = advert(page, "Field volunteer programme");
  Object.assign(proposed.jobs[0], {
    engagement: "Volunteer",
    engagementEvidence: "volunteer",
    salary: { value: "€20", evidence: fee },
    fee: { value: "€20 per day", evidence: fee },
  });
  expect(verifiedDiscoveryJobs(page, proposed, "Nature Trust", new Date())[0]).toMatchObject({
    engagement_type: "Volunteer",
    salary_text: "Voluntary",
    participation_fee: fee,
  });
});
it("verifies a printed deadline surrounded by weekday and time wording without inventing a posting date", () => {
  const evidence = "11:59pm on Monday 14 December 2026";
  const page = observeRecruitmentPage(
    `<main><h1>Nature's Storyteller</h1><p>${description} Applications close at ${evidence}. Recruitment pack 2026.</p></main>`,
    "https://trust.example.org/job",
  );
  const proposed = advert(page);
  proposed.jobs[0].closesAt = { value: "2026-12-14T23:59:00Z", evidence };
  proposed.jobs[0].postedAt = { value: "2026-11-12", evidence: "Recruitment pack 2026" };
  expect(verifiedDiscoveryJobs(page, proposed, "Nature Trust", new Date("2026-12-07"))[0].closes_at).toBe(
    "2026-12-14T23:59:00.000Z",
  );
});

it("follows observed cross-host redirects only after checking the destination crawl policy", async () => {
  const { sourceCrawler } = await import("../lib/source-crawl");
  const calls: string[] = [];
  const fetch: SourceTransport = async (url, _timeout, allow) => {
    calls.push(url);
    expect(allow(new URL(url))).toBe(true);
    if (url.endsWith("/robots.txt"))
      return {
        url,
        contentType: "text/plain",
        body: Buffer.from(url.includes("blocked") ? "User-agent: *\nDisallow: /" : "User-agent: *\nAllow: /"),
      };
    if (url.endsWith("/start"))
      return {
        url,
        contentType: "text/html",
        body: Buffer.alloc(0),
        status: 302,
        headers: { location: "https://newportal.example.org/jobs" },
      };
    return { url, contentType: "text/html", body: Buffer.from("Verified public vacancies") };
  };
  const crawler = sourceCrawler(["https://employer.example.org"], fetch, Date.now() + 10000, true);
  expect((await crawler.read("https://employer.example.org/start")).text).toContain("Verified public");
  expect(calls).toContain("https://newportal.example.org/robots.txt");
  const blocked = sourceCrawler(
    ["https://employer.example.org"],
    async (url, timeout, allow, request) =>
      url.endsWith("/start")
        ? {
            url,
            contentType: "text/html",
            body: Buffer.alloc(0),
            status: 302,
            headers: { location: "https://blocked.example.org/jobs" },
          }
        : fetch(url, timeout, allow, request),
    Date.now() + 10000,
    true,
  );
  await expect(blocked.read("https://employer.example.org/start")).rejects.toThrow("robots.txt");
});

it("rejects submitter-only employer attribution and evidence ranges shared across different vacancies", () => {
  const page = observeRecruitmentPage(
    `<main><h1>Nature's Storyteller</h1><p>${description.replace(" for Nature Trust", "")}</p></main>`,
    "https://recruitment.example.org/role",
  );
  const unattributed = advert(page);
  unattributed.jobs[0].advertEvidence = description.replace(" for Nature Trust", "");
  expect(() => verifiedDiscoveryJobs(page, unattributed, "Unrelated Employer", new Date())).toThrow(
    "submitter context",
  );
  const shared = observeRecruitmentPage(
    `<main><h2>Nature's Storyteller</h2><p>${description}</p><h2>Wetland Ranger</h2><p>Survey habitats and manage reserve operations for Nature Trust.</p></main>`,
    "https://recruitment.example.org/jobs",
  );
  const proposed = advert(shared);
  proposed.kind = "listing";
  proposed.jobs.push({ ...proposed.jobs[0], title: "Wetland Ranger" });
  expect(() => verifiedDiscoveryJobs(shared, proposed, "Nature Trust", new Date())).toThrow(
    "overlaps another vacancy",
  );
});

it("preserves vacancies inside a search form and titles in mixed-content containers", () => {
  const page = observeRecruitmentPage(
    `<form method="post"><input name="keyword"><div>Nature's Storyteller<div><p>${description}</p></div></div><button>Search jobs</button></form>`,
    "https://new.example.org/jobs",
  );
  expect(page.blocks.map((b) => b.text)).toContain("Nature's Storyteller");
  expect(verifiedDiscoveryJobs(page, advert(page), "Nature Trust", new Date())).toHaveLength(1);
  expect(page.blocks.map((b) => b.text).join(" ")).not.toContain("Search jobs");
});

it("verifies a redirected robots policy before reading the employer page", async () => {
  const { sourceCrawler } = await import("../lib/source-crawl");
  const calls: string[] = [];
  const read: SourceTransport = async (url, _timeout, allow) => {
    expect(allow(new URL(url))).toBe(true);
    calls.push(url);
    if (url === "https://employer.example.org/robots.txt")
      return {
        url,
        body: Buffer.alloc(0),
        contentType: "text/plain",
        status: 302,
        headers: { location: "https://policies.example.org/employer-robots.txt" },
      };
    return {
      url,
      body: Buffer.from(
        url.includes("policies") ? "User-agent: *\nDisallow: /careers" : "This must not be read",
      ),
      contentType: "text/plain",
    };
  };
  await expect(
    sourceCrawler(["https://employer.example.org"], read, Date.now() + 10000, true).read(
      "https://employer.example.org/careers",
    ),
  ).rejects.toThrow("robots.txt");
  expect(calls).toEqual([
    "https://employer.example.org/robots.txt",
    "https://policies.example.org/employer-robots.txt",
  ]);
});

it("ignores unresolved JavaScript template links and follows the real title link when a listing adds a requisition code", async () => {
  const root = "https://brand.example.org/careers";
  const job = "https://brand.example.org/job/42";
  const pages = {
    [root]: `<main><a href="{{job.Link}}">{{job.Title}}</a><a href="${job}">Nature's Storyteller</a><p>${description}</p></main>`,
    [job]: `<main><h1>Nature's Storyteller</h1><p>${description}</p></main>`,
  };
  expect(observeRecruitmentPage(pages[root], root).links).toHaveLength(1);
  const planner = vi.fn(async (page: DiscoveryObservation) => {
    const p = advert(page, page.url === root ? "Nature's Storyteller ABC123" : "Nature's Storyteller");
    if (page.url === root) p.kind = "listing";
    return p;
  });
  const result = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    { transport: transport(pages), planner },
  );
  expect(result.preview.complete).toBe(true);
  expect(result.items.map((j) => j.source_url)).toEqual([job]);
});

it("does not call a recent-jobs preview complete when the source advertises a larger result count", async () => {
  const root = "https://brand.example.org/jobs";
  const result = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    {
      transport: transport({
        [root]: `<main><h1>108 opportunities</h1><h2>Nature's Storyteller</h2><p>${description}</p></main>`,
      }),
      planner: async (page) => ({ ...advert(page), kind: "listing" }),
    },
  );
  expect(result.items).toHaveLength(1);
  expect(result.preview.complete).toBe(false);
  expect(result.preview.adaptive?.issues[0].reason).toContain("108 opportunities but only 1");
});

it("treats unavailable robots routes separately from denied access and real advert errors", async () => {
  const { sourceCrawler } = await import("../lib/source-crawl");
  for (const status of [400, 405, 401, 403, 406, 429, 503]) {
    const read: SourceTransport = async (url) => {
      if (url.endsWith("/robots.txt")) throw Error(`Source HTTP ${status}`);
      return { url, body: Buffer.from("Public vacancies"), contentType: "text/html" };
    };
    const run = sourceCrawler(["https://brand.example.org"], read).read("https://brand.example.org/jobs");
    if ([400, 405].includes(status)) expect((await run).text).toBe("Public vacancies");
    else await expect(run).rejects.toThrow(`HTTP ${status}`);
  }
  await expect(
    sourceCrawler(["https://brand.example.org"], async (url) => {
      if (url.endsWith("/robots.txt"))
        return { url, body: Buffer.from("User-agent: *\nAllow: /"), contentType: "text/plain" };
      throw Error("Source HTTP 400");
    }).read("https://brand.example.org/jobs"),
  ).rejects.toThrow("HTTP 400");
});

it("renders an empty search template before accepting no vacancies and follows generic numeric detail links", async () => {
  const root = "https://portal.example.org/",
    job = root + "job/42",
    pool = root + "job/43";
  const pages = {
    [root]: '<main><h1>Search Jobs</h1><input name="keyword"><p>No vacancies found</p></main>',
    [job]: `<main><h1>Nature's Storyteller</h1><p>${description}</p></main>`,
    [pool]:
      "<main><h1>Register your interest</h1><p>We will contact you when roles become available.</p></main>",
  };
  const planner = vi.fn(async (page: DiscoveryObservation) =>
    page.url === job
      ? advert(page)
      : page.url === pool
        ? plan({ kind: "non_job", evidence: "We will contact you when roles become available." })
        : page.links.length
          ? plan({ kind: "listing", jobs: advert(page).jobs })
          : plan({ kind: "empty", evidence: "No vacancies found" }),
  );
  const renderer = vi.fn(async () => ({
    url: root,
    html: '<main><h1>2 results</h1><a href="/job/42">More Info</a><a href="/job/43">More Info</a></main>',
    more: false,
  }));
  const result = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    { transport: transport(pages), planner, renderer },
  );
  expect(renderer).toHaveBeenCalledOnce();
  expect(result.preview.complete).toBe(true);
  expect(result.items.map((j) => j.source_url)).toEqual([job]);
  expect(result.preview.adaptive?.excludedUrls).toEqual([pool]);
});

it("uses the labelled deadline when a quote also includes its posting date", () => {
  const text = "Posted 1 December 2026. Applications close on 14 December, 2026.";
  const page = observeRecruitmentPage(
    `<main><h1>Nature's Storyteller</h1><p>${description}</p><p>${text}</p></main>`,
    "https://trust.example.org/job/42",
  );
  const p = advert(page);
  p.jobs[0].closesAt = {
    value: "2026-12-14",
    evidence: text.replace("Applications close on", "Closing date:"),
  };
  // The evidence itself must remain verbatim; a paraphrased field is ignored.
  expect(verifiedDiscoveryJobs(page, p, "Nature Trust", new Date())[0].closes_at).toBeUndefined();
  const labelled = "Posted 1 December 2026. Closing date: 14 December, 2026.";
  const actual = observeRecruitmentPage(
    `<main><h1>Nature's Storyteller</h1><p>${description}</p><p>${labelled}</p></main>`,
    "https://trust.example.org/job/42",
  );
  const proposed = advert(actual);
  proposed.jobs[0].closesAt = { value: "2026-12-14", evidence: labelled };
  expect(verifiedDiscoveryJobs(actual, proposed, "Nature Trust", new Date())[0].closes_at).toBe(
    "2026-12-14T23:59:59.999Z",
  );
});

it("rejects a speculative trustee interest register even when the model proposes it as an advert", () => {
  const title = "Trustee roles - Register your interest";
  const page = observeRecruitmentPage(
    `<main><h1>${title}</h1><p>${description}</p><p>We will contact you when trustee roles become available.</p></main>`,
    "https://trust.example.org/job/43",
  );
  expect(() => verifiedDiscoveryJobs(page, advert(page, title), "Nature Trust", new Date())).toThrow(
    "not a current vacancy",
  );
});

it("reads a discovered RSS feed through the existing feed parser without model interpretation", async () => {
  const root = "https://brand.example.org/careers",
    feed = "https://feeds.example.org/jobs.xml";
  const pages = {
    [root]: `<main><a href="${feed}">RSS jobs feed</a></main>`,
    [feed]:
      '<?xml version="1.0"?><rss><channel><title>Careers feed</title><item><guid>vacancy-42</guid><title>Wetland Ranger</title><link>https://brand.example.org/job/42</link><description>Restore wetland habitats and coordinate conservation volunteers.</description><company>Nature Trust</company></item></channel></rss>',
  };
  const planner = vi.fn(async () => plan({ kind: "hub", follow: [{ linkId: 0, purpose: "page" }] }));
  const result = await discoverRecruitment(
    { url: root, name: "Nature Trust" },
    { transport: transport(pages), planner },
  );
  expect(planner).toHaveBeenCalledOnce();
  expect(result.items[0]).toMatchObject({
    title: "Wetland Ranger",
    organisation_name: "Nature Trust",
    source_content_kind: "feed",
    source_url: "https://brand.example.org/job/42",
  });
  expect(result.preview.complete).toBe(true);
  expect(result.preview.adaptive?.seenUrls).toEqual(["https://brand.example.org/job/42"]);
  expect(result.preview.coverage).toBe("rolling");
});
