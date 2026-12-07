import { expect, it, vi } from "vitest";
import { readSource } from "../lib/source-reader";
import type { SourceTransport } from "../lib/source-crawl";
import { occupopMissingPolicy } from "../lib/source-provider-policy";
import { canonicalUrl } from "../lib/directory-url";

const text =
  "You will lead a conservation programme, working with communities to restore habitats, protect wildlife and support volunteers. Responsibilities include project planning, delivery and monitoring. Apply with your CV.";
const now = new Date("2026-12-07T10:00:00Z");
const structured = (url: string) =>
  `<main><h1>Careers at Nature Trust</h1><h1>Programme Manager</h1><script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Programme Manager", description: text, url, validThrough: "2026-12-29", hiringOrganization: { name: "Nature Trust" } })}</script><a href="/Account/Login">Apply for job</a></main>`;
function transport(pages: Record<string, string | ((request: unknown) => string)>): SourceTransport {
  return vi.fn(async (url, _timeout, allow, request) => {
    expect(allow(new URL(url))).toBe(true);
    if (url.endsWith("/robots.txt"))
      return { url, body: Buffer.from("User-agent: *\nAllow: /"), contentType: "text/plain" };
    const page = pages[url];
    if (page === undefined) throw new Error("Unexpected URL " + url);
    const value = typeof page === "function" ? page(request) : page;
    return {
      url,
      body: Buffer.from(value),
      contentType: value.startsWith("{") ? "application/json" : "text/html",
    };
  });
}
it("recognises submitted individual adverts without asking users for a contribution type or following Apply links", async () => {
  const url = "https://www.jobtrain.co.uk/nature/Job/JobDetail?JobId=41";
  const read = transport({ [url]: structured(url + "&Source=JobtrainGoogle") });
  const result = await readSource({ url }, { transport: read, now });
  expect(result.items).toHaveLength(1);
  expect(result.items[0]).toMatchObject({ title: "Programme Manager", source_url: url });
  expect(canonicalUrl(url + "&Source=JobtrainGoogle")).toBe(canonicalUrl(url));
  expect(canonicalUrl(url.replace("41", "42"))).not.toBe(canonicalUrl(url));
});
it("recognises an ordinary HTML advert submitted in automatic mode", async () => {
  const url = "https://trust.example.org/opportunity";
  const result = await readSource(
    { url, config: { organisation: "Nature Trust" } },
    { now, transport: transport({ [url]: `<main><h1>Community Ranger</h1><p>${text}</p></main>` }) },
  );
  expect(result.preview).toMatchObject({ kind: "job", count: 1, liveCount: 1 });
});
it("accepts a concrete field volunteer programme and preserves its participation fee", async () => {
  const url = "https://trust.example.org/volunteering";
  const result = await readSource(
    { url, config: { organisation: "Nature Trust" } },
    {
      now,
      transport: transport({
        [url]: `<main><h1>Field volunteer program</h1><p>Activities include wildlife monitoring and marine ecosystem restoration at our island field station. The minimum stay is 15 calendar days. Participation costs 20 euros per day, including accommodation but excluding meals. Our two-stage application process begins with the application form and is followed by an interview.</p></main>`,
      }),
    },
  );
  expect(result.preview).toMatchObject({ kind: "job", count: 1, liveCount: 1 });
  expect(result.items[0]).toMatchObject({
    title: "Field volunteer program",
    engagement_type: "Volunteer",
    salary_text: "Voluntary",
    source_url: url,
  });
  expect(result.items[0].feed_text).toContain("20 euros per day");
});
it("does not turn a general volunteer information hub into an advertised programme", async () => {
  const url = "https://trust.example.org/volunteering";
  await expect(
    readSource(
      { url },
      {
        now,
        transport: transport({
          [url]: `<main><h1>Volunteer opportunities</h1><p>We value the commitment of volunteers around the world. ${text} Learn about our volunteering community and check back for future activities.</p></main>`,
        }),
      },
    ),
  ).rejects.toThrow("No complete vacancy list");
});
it("follows a careers hub's public Jobtrain board and reads every page before accepting it", async () => {
  const hub = "https://trust.example.org/careers",
    board = "https://www.jobtrain.co.uk/nature/Home/Job";
  const pages: Record<string, string> = {
    [hub]: `<main><h1>Careers</h1><a href="${board}">Current vacancies</a></main>`,
    [board]: `<input id="requestUrl" data-request-url="/nature/Home/_JobCard">`,
  };
  for (let skip = 0; skip < 13; skip += 12) {
    const ids = Array.from({ length: Math.min(12, 13 - skip) }, (_, i) => i + skip + 1);
    pages[`https://www.jobtrain.co.uk/nature/Home/_JobCard?Skip=${skip}`] =
      `<input id="totalMatchRecords" value="13"><input id="totalCurrentRecords" value="${ids.length}">` +
      ids.map((id) => `<a href="/nature/Job/JobDetail?JobId=${id}">Programme Manager</a>`).join("");
    for (const id of ids) {
      const url = `https://www.jobtrain.co.uk/nature/Job/JobDetail?JobId=${id}`;
      pages[url] = structured(url);
    }
  }
  const result = await readSource({ url: hub }, { transport: transport(pages), now });
  expect(result.items).toHaveLength(13);
  const incomplete = {
    ...pages,
    ["https://www.jobtrain.co.uk/nature/Home/_JobCard?Skip=12"]:
      '<input id="totalMatchRecords" value="13"><input id="totalCurrentRecords" value="0">',
  };
  await expect(readSource({ url: hub }, { transport: transport(incomplete), now })).rejects.toThrow(
    "incomplete",
  );
});
it("reads WWF's public widget, preserving every paginated role and each complete description", async () => {
  const board = "https://www.wwfchina.org/zh/jobs",
    api = "https://www.wwfchina.org/api/wwf/jobs";
  const pages = {
    [board]: "<div id='jobs_list'></div>",
    [api]: (request: unknown) => {
      const body = JSON.parse((request as { body: string }).body);
      expect(body.keywords).toBe("");
      return JSON.stringify({
        code: 1,
        data: {
          current_page: body.page,
          last_page: 2,
          total: 2,
          data: [{ id: body.page, title: "Conservation Officer", end_date: null }],
        },
      });
    },
    "https://www.wwfchina.org/zh/jobs/1": `<div id="jobs_detail"><p>Location: Chengdu</p><p>${text}</p></div>`,
    "https://www.wwfchina.org/zh/jobs/2": `<div id="jobs_detail"><p>Location: Xi'an</p><p>${text}</p></div>`,
  };
  const result = await readSource({ url: board }, { transport: transport(pages), now });
  expect(result.items).toHaveLength(2);
  expect(result.items[0]).toMatchObject({ location_text: "Chengdu", country_code: "CN" });
  const broken = { ...pages, "https://www.wwfchina.org/zh/jobs/2": "<div>Unavailable</div>" };
  await expect(readSource({ url: board }, { transport: transport(broken), now })).rejects.toThrow(
    "description",
  );
});
it("reads an inline vacancy under a generic board heading and scopes facts to that role", async () => {
  const url = "https://planetpatrol.co/job-opportunities/";
  const result = await readSource(
    { url, config: { organisation: "Nature Trust" } },
    {
      now,
      transport: transport({
        [url]: `<h1>Job Opportunities</h1><section class="e-parent"><h2>Fundraising Manager</h2><p>${text} Remote. Permanent. £30-35,000 per annum. You must have the legal right to work in the UK. Applications will close at midnight on Sunday 13th December.</p></section><section><h2>Volunteer Roles</h2>General information, not a specific advertised role.</section>`,
      }),
    },
  );
  expect(result.items).toHaveLength(1);
  expect(result.items[0]).toMatchObject({
    title: "Fundraising Manager",
    closes_at: "2026-12-13T23:59:59.999Z",
    workplace: "Remote",
    location_text: "Remote in the UK",
    country_code: "GB",
    salary_text: "£30,000 – £35,000 per year",
  });
  expect(result.items[0].feed_text).not.toContain("General information");
});
it("resolves migrated public Occupop advert URLs through verified Cezanne job data", async () => {
  const original = "https://api.occupop.com/job/application/conservation-manager-abc",
    target = "https://recruitment.cezannehr.com/job/application/conservation-manager-abc";
  const pages = {
    [target]: "<div>Application loading</div>",
    "https://gateway.server.occupop.com/graphql": (request: unknown) => {
      const body = JSON.parse((request as { body: string }).body);
      expect(body.variables.uuid).toBe("conservation-manager-abc");
      expect(body.query).not.toMatch(/mutation|cvUpload|questionsForm|customFieldsForApplicants/);
      return JSON.stringify({
        data: {
          careersPage: {
            getJob: {
              uuid: "job-1",
              uniqueSlug: "conservation-manager-abc",
              title: "Conservation Manager",
              description: text,
              hiringCompany: { name: "Nature Trust" },
              isActive: true,
              closedForApplicants: false,
              publishedAt: "2026-12-04 15:00:00",
              closeDate: "2026-12-31 00:00:00",
            },
          },
        },
      });
    },
  };
  const result = await readSource({ url: original }, { transport: transport(pages), now });
  expect(result.items).toHaveLength(1);
  expect(result.items[0]).toMatchObject({
    source_url: target,
    title: "Conservation Manager",
    organisation_name: "Nature Trust",
  });
});
it("never treats a training programme or generic recruitment hub as a job advert", async () => {
  const url = "https://trust.example.org/certificate";
  await expect(
    readSource(
      { url },
      {
        transport: transport({
          [url]: `<main><h1>Tropical Forest Certificate Programme</h1><p>Apply for our training course. Tuition costs £7,500. ${text}</p></main>`,
        }),
        now,
      },
    ),
  ).rejects.toThrow("No complete vacancy list");
});
it("limits the missing-policy exception to the exact known public gateway response", () => {
  const url = new URL("https://gateway.server.occupop.com/robots.txt"),
    body = JSON.stringify({
      errors: [
        {
          message: "GraphQL operations must contain a non-empty `query` or a `persistedQuery` extension.",
          extensions: { code: "BAD_REQUEST" },
        },
      ],
    });
  expect(occupopMissingPolicy(url, 400, "application/json; charset=utf-8", body)).toBe(true);
  for (const status of [200, 401, 403, 404, 429, 500])
    expect(occupopMissingPolicy(url, status, "application/json", body)).toBe(false);
  for (const other of [
    "https://example.org/robots.txt",
    "https://gateway.server.occupop.com/graphql",
    "https://gateway.server.occupop.com/robots.txt?bypass=1",
  ])
    expect(occupopMissingPolicy(new URL(other), 400, "application/json", body)).toBe(false);
  expect(occupopMissingPolicy(url, 400, "text/html", body)).toBe(false);
  expect(occupopMissingPolicy(url, 400, "application/json", body.replace("BAD_REQUEST", "FORBIDDEN"))).toBe(
    false,
  );
  expect(occupopMissingPolicy(url, 400, "application/json", '{"errors":[{"message":"Access denied"}]}')).toBe(
    false,
  );
  expect(
    occupopMissingPolicy(
      url,
      400,
      "application/json",
      JSON.stringify({ errors: [...JSON.parse(body).errors, ...JSON.parse(body).errors] }),
    ),
  ).toBe(false);
});
