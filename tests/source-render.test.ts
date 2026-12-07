import { expect, it } from "vitest";
import { browserReadRequest } from "../lib/source-render";

it("permits observed public job searches and query-only GraphQL without permitting application mutations", () => {
  const headers = {
    "content-type": "application/x-www-form-urlencoded",
    cookie: "anonymous-session=public",
    authorization: "must-not-forward",
  };
  expect(
    browserReadRequest(
      "POST",
      new URL("https://jobs.example.org/Search/JobsSearchResults"),
      "keywords=&page=1",
      headers,
    ),
  ).toMatchObject({
    method: "POST",
    contentType: "application/x-www-form-urlencoded",
    browser: true,
    publicHeaders: { cookie: "anonymous-session=public" },
  });
  expect(
    browserReadRequest("GET", new URL("https://jobs.example.org/list"), " ", headers)?.publicHeaders,
  ).not.toHaveProperty("authorization");
  expect(
    browserReadRequest(
      "POST",
      new URL("https://jobs.example.org/graphql"),
      JSON.stringify({ query: "query { jobs { title } }" }),
      { "content-type": "application/json" },
    ),
  ).not.toBeNull();
  for (const [path, body] of [
    ["/graphql", JSON.stringify({ query: "mutation { applyForJob { id } }" })],
    ["/search/deleteCandidate", "id=1"],
    ["/application/upload", "jobs=1"],
    ["/jobs/search", "password=secret"],
  ])
    expect(browserReadRequest("POST", new URL("https://jobs.example.org" + path), body, headers)).toBeNull();
});

it("permits anonymous read preflights but excludes authenticated or non-read methods", () => {
  const url = new URL("https://recruitment.example.org/jobs/search");
  expect(
    browserReadRequest("OPTIONS", url, "", {
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    }),
  ).toMatchObject({ method: "OPTIONS", browser: true });
  expect(browserReadRequest("OPTIONS", url, "", { "access-control-request-method": "DELETE" })).toBeNull();
  expect(
    browserReadRequest("OPTIONS", url, "", {
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization",
    }),
  ).toBeNull();
});

it("allows an observed public search request whose payload contains only portal identifiers", () => {
  expect(
    browserReadRequest(
      "POST",
      new URL("https://recruitment.example.org/Search/Ajax/HomeSearch"),
      JSON.stringify({ partnerId: 8, siteId: 1 }),
      { "content-type": "application/json" },
    ),
  ).toMatchObject({ method: "POST" });
  expect(
    browserReadRequest("POST", new URL("https://recruitment.example.org/WebTracker/GetScript"), "{}", {
      "content-type": "application/json",
    }),
  ).toBeNull();
});

it("recognises observed public listing actions in an AJAX query while excluding query-based mutations", () => {
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  expect(
    browserReadRequest(
      "POST",
      new URL("https://board.example.org/?ajax=get_listings"),
      "search_keywords=&filter_job_type=ocean",
      headers,
    ),
  ).toMatchObject({ method: "POST" });
  expect(
    browserReadRequest(
      "POST",
      new URL("https://board.example.org/?ajax=delete_application&search=jobs"),
      "id=1",
      headers,
    ),
  ).toBeNull();
});

it("preserves observed anonymous portal and language headers while excluding authorization and forwarding overrides", () => {
  const request = browserReadRequest("GET", new URL("https://recruitment.example.org/jobs"), "", {
    "accept-language": "en-GB",
    "x-careers-tenant": "public-tenant",
    authorization: "must-not-forward",
    "x-forwarded-for": "127.0.0.1",
    "x-vercel-protection-bypass": "must-not-forward",
  });
  expect(request?.publicHeaders).toEqual({ "accept-language": "en-GB", "x-careers-tenant": "public-tenant" });
});
